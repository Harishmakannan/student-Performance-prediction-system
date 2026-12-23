import argparse
import json
from pathlib import Path

import joblib
import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    precision_score,
    r2_score,
    recall_score,
)
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.svm import SVC, SVR
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.linear_model import LinearRegression


FEATURE_CANDIDATES = [
    "Study_Hours",
    "Phone_Usage",
    "Sleep_Hours",
    "Student_Marks",
    "Attendance",
]
REGRESSION_TARGET = "Student_Marks"
CLASSIFICATION_TARGET = "Performance"


def build_preprocessor(features: pd.DataFrame, scale_numeric: bool) -> ColumnTransformer:
    numeric_features = features.select_dtypes(include="number").columns.tolist()
    categorical_features = [
        column for column in features.columns if column not in numeric_features
    ]

    numeric_steps = [("imputer", SimpleImputer(strategy="median"))]
    if scale_numeric:
        numeric_steps.append(("scaler", StandardScaler()))

    transformers = [
        (
            "numeric",
            Pipeline(numeric_steps),
            numeric_features,
        )
    ]
    if categorical_features:
        transformers.append(
            (
                "categorical",
                Pipeline(
                    [
                        ("imputer", SimpleImputer(strategy="most_frequent")),
                        (
                            "encoder",
                            OneHotEncoder(handle_unknown="ignore"),
                        ),
                    ]
                ),
                categorical_features,
            )
        )
    return ColumnTransformer(transformers=transformers, remainder="drop")


def make_pipeline(
    features: pd.DataFrame, estimator, scale_numeric: bool
) -> Pipeline:
    return Pipeline(
        [
            ("preprocessor", build_preprocessor(features, scale_numeric)),
            ("model", estimator),
        ]
    )


def available_features(data: pd.DataFrame, target: str) -> list[str]:
    return [
        column
        for column in FEATURE_CANDIDATES
        if column in data.columns and column != target
    ]


def split_data(features, target, classification: bool):
    stratify = None
    if classification:
        class_counts = target.value_counts()
        if len(class_counts) > 1 and class_counts.min() >= 2:
            stratify = target
        else:
            print(
                "Warning: one or more classes have fewer than two rows; "
                "using a non-stratified split."
            )
    return train_test_split(
        features,
        target,
        test_size=0.2,
        random_state=42,
        stratify=stratify,
    )


def train_regression(data: pd.DataFrame, output_dir: Path) -> dict:
    features = available_features(data, REGRESSION_TARGET)
    if REGRESSION_TARGET not in data.columns or not features:
        print(f"Skipping regression: {REGRESSION_TARGET} or its features are absent.")
        return {}

    usable = data.dropna(subset=[REGRESSION_TARGET]).copy()
    X = usable[features]
    y = pd.to_numeric(usable[REGRESSION_TARGET], errors="raise")
    X_train, X_test, y_train, y_test = split_data(X, y, classification=False)

    candidates = [
        ("Linear Regression", LinearRegression(), True),
        (
            "Random Forest Regressor",
            RandomForestRegressor(
                n_estimators=300, min_samples_leaf=2, random_state=42
            ),
            False,
        ),
        (
            "Decision Tree Regressor",
            DecisionTreeRegressor(min_samples_leaf=4, random_state=42),
            False,
        ),
        ("Support Vector Regressor", SVR(), True),
    ]
    fitted = {}
    rows = []
    for name, estimator, scale_numeric in candidates:
        model = make_pipeline(X_train, estimator, scale_numeric)
        model.fit(X_train, y_train)
        predictions = model.predict(X_test)
        mse = mean_squared_error(y_test, predictions)
        rows.append(
            {
                "model": name,
                "mae": float(mean_absolute_error(y_test, predictions)),
                "mse": float(mse),
                "rmse": float(np.sqrt(mse)),
                "r2": float(r2_score(y_test, predictions)),
            }
        )
        fitted[name] = (model, predictions)

    results = pd.DataFrame(rows).sort_values(["mae", "r2"], ascending=[True, False])
    winner = results.iloc[0]["model"]
    best_model, best_predictions = fitted[winner]
    results.to_csv(output_dir / "regression_model_comparison.csv", index=False)
    joblib.dump(best_model, output_dir / "best_regressor.joblib")

    fig, axis = plt.subplots(figsize=(7, 6))
    axis.scatter(y_test, best_predictions, alpha=0.8)
    limits = [
        min(float(y_test.min()), float(np.min(best_predictions))),
        max(float(y_test.max()), float(np.max(best_predictions))),
    ]
    axis.plot(limits, limits, "r--", label="Ideal prediction")
    axis.set(
        xlabel="Actual Student Marks",
        ylabel="Predicted Student Marks",
        title=f"Actual vs Predicted Marks ({winner})",
    )
    axis.legend()
    fig.tight_layout()
    fig.savefig(output_dir / "actual_vs_predicted_marks.png", dpi=150)
    plt.close(fig)

    importance = permutation_importance(
        best_model,
        X_test,
        y_test,
        scoring="neg_mean_absolute_error",
        n_repeats=10,
        random_state=42,
    )
    save_feature_importance(
        features,
        importance.importances_mean,
        output_dir / "regression_feature_importance.png",
        f"Regression Feature Importance ({winner})",
    )

    return {
        "target": REGRESSION_TARGET,
        "selected_model": winner,
        "selection_metric": "lowest test MAE (R² used as tie-breaker)",
        "features": features,
        "training_rows": len(X_train),
        "testing_rows": len(X_test),
        "metrics": results.to_dict(orient="records"),
        "best_model_path": "best_regressor.joblib",
        "numeric_features": X.select_dtypes(include="number").columns.tolist(),
        "categorical_features": [
            column
            for column in X.columns
            if column not in X.select_dtypes(include="number").columns
        ],
    }


def train_classification(data: pd.DataFrame, output_dir: Path) -> dict:
    features = available_features(data, CLASSIFICATION_TARGET)
    if CLASSIFICATION_TARGET not in data.columns or not features:
        print(
            f"Skipping classification: {CLASSIFICATION_TARGET} "
            "or its features are absent."
        )
        return {}

    usable = data.dropna(subset=[CLASSIFICATION_TARGET]).copy()
    X = usable[features]
    y = usable[CLASSIFICATION_TARGET].astype(str)
    X_train, X_test, y_train, y_test = split_data(X, y, classification=True)

    candidates = [
        (
            "Decision Tree Classifier",
            DecisionTreeClassifier(
                max_depth=5, class_weight="balanced", random_state=42
            ),
            False,
        ),
        (
            "Random Forest Classifier",
            RandomForestClassifier(
                n_estimators=300,
                class_weight="balanced",
                min_samples_leaf=2,
                random_state=42,
            ),
            False,
        ),
        ("Support Vector Classifier", SVC(class_weight="balanced"), True),
    ]
    labels = sorted(y.unique())
    fitted = {}
    rows = []
    for name, estimator, scale_numeric in candidates:
        model = make_pipeline(X_train, estimator, scale_numeric)
        model.fit(X_train, y_train)
        predictions = model.predict(X_test)
        rows.append(
            {
                "model": name,
                "accuracy": float(accuracy_score(y_test, predictions)),
                "precision_weighted": float(
                    precision_score(
                        y_test, predictions, average="weighted", zero_division=0
                    )
                ),
                "recall_weighted": float(
                    recall_score(
                        y_test, predictions, average="weighted", zero_division=0
                    )
                ),
                "f1_weighted": float(
                    f1_score(
                        y_test, predictions, average="weighted", zero_division=0
                    )
                ),
                "f1_macro": float(
                    f1_score(y_test, predictions, average="macro", zero_division=0)
                ),
            }
        )
        fitted[name] = (model, predictions)

    results = pd.DataFrame(rows).sort_values(
        ["f1_macro", "accuracy"], ascending=[False, False]
    )
    winner = results.iloc[0]["model"]
    best_model, best_predictions = fitted[winner]
    results.to_csv(output_dir / "classification_model_comparison.csv", index=False)
    joblib.dump(best_model, output_dir / "best_classifier.joblib")

    matrix = confusion_matrix(y_test, best_predictions, labels=labels)
    fig, axis = plt.subplots(figsize=(7, 6))
    sns.heatmap(
        matrix,
        annot=True,
        fmt="d",
        cmap="Blues",
        xticklabels=labels,
        yticklabels=labels,
        ax=axis,
    )
    axis.set(
        xlabel="Predicted Performance",
        ylabel="Actual Performance",
        title=f"Confusion Matrix ({winner})",
    )
    fig.tight_layout()
    fig.savefig(output_dir / "confusion_matrix.png", dpi=150)
    plt.close(fig)

    importance = permutation_importance(
        best_model,
        X_test,
        y_test,
        scoring="f1_macro",
        n_repeats=10,
        random_state=42,
    )
    save_feature_importance(
        features,
        importance.importances_mean,
        output_dir / "classification_feature_importance.png",
        f"Classification Feature Importance ({winner})",
    )

    marks_determine_performance = False
    if "Student_Marks" in usable.columns:
        marks_determine_performance = bool(
            (usable.groupby("Student_Marks")[CLASSIFICATION_TARGET].nunique() <= 1)
            .all()
        )

    return {
        "target": CLASSIFICATION_TARGET,
        "selected_model": winner,
        "selection_metric": "highest test macro F1 (accuracy used as tie-breaker)",
        "features": features,
        "training_rows": len(X_train),
        "testing_rows": len(X_test),
        "labels": labels,
        "confusion_matrix": matrix.tolist(),
        "metrics": results.to_dict(orient="records"),
        "best_model_path": "best_classifier.joblib",
        "numeric_features": X.select_dtypes(include="number").columns.tolist(),
        "categorical_features": [
            column
            for column in X.columns
            if column not in X.select_dtypes(include="number").columns
        ],
        "marks_alone_determines_performance_in_dataset": marks_determine_performance,
    }


def save_feature_importance(
    features: list[str], values, output_path: Path, title: str
) -> None:
    order = np.argsort(values)
    fig, axis = plt.subplots(figsize=(8, max(4, len(features) * 0.55)))
    axis.barh(np.asarray(features)[order], np.asarray(values)[order])
    axis.set(xlabel="Mean permutation importance", title=title)
    fig.tight_layout()
    fig.savefig(output_path, dpi=150)
    plt.close(fig)


def save_comparison_chart(regression: dict, classification: dict, output_path: Path):
    panels = []
    if regression:
        panels.append(("Regression", regression["metrics"], "mae", "MAE (lower is better)"))
    if classification:
        panels.append(
            (
                "Classification",
                classification["metrics"],
                "f1_macro",
                "Macro F1 (higher is better)",
            )
        )
    if not panels:
        return

    fig, axes = plt.subplots(1, len(panels), figsize=(7 * len(panels), 5))
    if len(panels) == 1:
        axes = [axes]
    for axis, (title, metrics, metric, ylabel) in zip(axes, panels):
        names = [entry["model"] for entry in metrics]
        scores = [entry[metric] for entry in metrics]
        axis.bar(names, scores, color=sns.color_palette("deep", len(names)))
        axis.set(title=title, ylabel=ylabel)
        axis.tick_params(axis="x", labelrotation=25)
        axis.set_axisbelow(True)
        axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(output_path, dpi=150)
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Inspect a student CSV, train candidate models, and save metrics."
    )
    parser.add_argument("--data", required=True, help="Path to the input CSV file")
    parser.add_argument(
        "--output-dir",
        default="artifacts",
        help="Directory for models, metrics, configuration, and plots",
    )
    args = parser.parse_args()

    data_path = Path(args.data).expanduser().resolve()
    if not data_path.is_file():
        raise FileNotFoundError(f"CSV file not found: {data_path}")

    output_dir = Path(args.output_dir).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    data = pd.read_csv(data_path)
    data.columns = data.columns.str.strip()
    for column in data.select_dtypes(include="object").columns:
        data[column] = data[column].str.strip()

    print(f"Dataset: {data_path}")
    print(f"Shape: {data.shape}")
    print("\nDataset information:")
    data.info()
    print("\nColumns:", data.columns.tolist())
    print("\nData types:\n", data.dtypes.to_string())
    print("\nStatistical summary:\n", data.describe(include="all").to_string())
    print("\nMissing values before preprocessing:\n", data.isna().sum().to_string())

    duplicate_count = int(data.duplicated().sum())
    print(f"\nExact duplicate rows removed: {duplicate_count}")
    data = data.drop_duplicates().copy()

    numeric = data.select_dtypes(include="number")
    outlier_report = {}
    for column in numeric.columns:
        q1, q3 = numeric[column].quantile([0.25, 0.75])
        iqr = q3 - q1
        lower, upper = q1 - 1.5 * iqr, q3 + 1.5 * iqr
        count = int(((numeric[column] < lower) | (numeric[column] > upper)).sum())
        outlier_report[column] = {
            "iqr_lower_bound": float(lower),
            "iqr_upper_bound": float(upper),
            "outlier_count": count,
        }
    print("\nIQR outlier counts (valid-range values are retained):")
    print(json.dumps(outlier_report, indent=2))

    if numeric.shape[1]:
        fig, axis = plt.subplots(figsize=(9, 7))
        sns.heatmap(numeric.corr(), annot=True, fmt=".2f", cmap="coolwarm", center=0, ax=axis)
        axis.set_title("Numeric Feature Correlation Heatmap")
        fig.tight_layout()
        fig.savefig(output_dir / "correlation_heatmap.png", dpi=150)
        plt.close(fig)

    target_candidates = []
    if REGRESSION_TARGET in data.columns and pd.api.types.is_numeric_dtype(
        data[REGRESSION_TARGET]
    ):
        target_candidates.append(f"{REGRESSION_TARGET} (regression)")
    if CLASSIFICATION_TARGET in data.columns and not pd.api.types.is_numeric_dtype(
        data[CLASSIFICATION_TARGET]
    ):
        target_candidates.append(f"{CLASSIFICATION_TARGET} (classification)")
    print("\nTarget candidates found in this CSV:", target_candidates)
    print(
        "Identifier-like columns are excluded from predictors:",
        [column for column in ["Student_ID", "Student_Name"] if column in data.columns],
    )

    regression = train_regression(data, output_dir)
    classification = train_classification(data, output_dir)
    save_comparison_chart(
        regression, classification, output_dir / "model_comparison.png"
    )

    config = {
        "source_csv": str(data_path),
        "random_state": 42,
        "test_size": 0.2,
        "removed_exact_duplicate_rows": duplicate_count,
        "missing_values": {
            column: int(count) for column, count in data.isna().sum().items()
        },
        "outlier_report": outlier_report,
        "excluded_identifier_columns": [
            column for column in ["Student_ID", "Student_Name"] if column in data.columns
        ],
        "preprocessing": {
            "numeric_features": "median imputation; standard scaling for linear/SVM models",
            "categorical_features": "most-frequent imputation; one-hot encoding with unknown values ignored",
            "target_missing_rows": "dropped separately for each target",
        },
        "targets": {
            "regression": regression or None,
            "classification": classification or None,
        },
    }
    with (output_dir / "feature_config.json").open("w", encoding="utf-8") as file:
        json.dump(config, file, indent=2)

    print(f"\nSaved model artifacts, configuration, metrics, and plots to: {output_dir}")
    print("\nModel results:")
    print(json.dumps(config["targets"], indent=2))
    if classification.get("marks_alone_determines_performance_in_dataset"):
        print(
            "\nCaution: in this dataset each Student_Marks value maps to exactly one "
            "Performance label. Classification results that use Student_Marks as an "
            "input reflect this relationship and may not measure independent prediction "
            "from behavioral features."
        )


if __name__ == "__main__":
    main()
