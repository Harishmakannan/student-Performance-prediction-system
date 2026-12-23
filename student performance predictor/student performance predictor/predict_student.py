import json
from pathlib import Path

import joblib
import pandas as pd


BASE_DIR = Path(__file__).resolve().parent
ARTIFACTS_DIR = BASE_DIR / "artifacts"
CONFIG_PATH = ARTIFACTS_DIR / "feature_config.json"


def load_config() -> dict:
    if not CONFIG_PATH.is_file():
        raise FileNotFoundError(
            f"Model configuration not found: {CONFIG_PATH}\n"
            "Train the models first with:\n"
            'python .\\train_student_models.py --data ".\\student_performance_120_students.csv"'
        )
    with CONFIG_PATH.open(encoding="utf-8") as file:
        return json.load(file)


def prompt_for_features(feature_names: list[str]) -> pd.DataFrame:
    values = {}
    print("Enter the student's details:")
    for feature in feature_names:
        while True:
            answer = input(f"{feature}: ").strip()
            try:
                values[feature] = float(answer)
                break
            except ValueError:
                print("Please enter a number.")
    return pd.DataFrame([values], columns=feature_names)


def main() -> None:
    config = load_config()
    targets = config.get("targets", {})
    models = {}
    all_features = []

    for task in ("regression", "classification"):
        details = targets.get(task)
        if not details:
            continue
        model_path = ARTIFACTS_DIR / details["best_model_path"]
        if not model_path.is_file():
            raise FileNotFoundError(
                f"Trained model not found: {model_path}\n"
                "Run train_student_models.py before making predictions."
            )
        models[task] = (joblib.load(model_path), details)
        for feature in details["features"]:
            if feature not in all_features:
                all_features.append(feature)

    if not models:
        raise RuntimeError(f"No trained model configurations found in {CONFIG_PATH}")

    inputs = prompt_for_features(all_features)
    print("\nPrediction:")
    if "classification" in models:
        model, details = models["classification"]
        prediction = model.predict(inputs[details["features"]])[0]
        selected_metrics = next(
            (
                metrics
                for metrics in details.get("metrics", [])
                if metrics.get("model") == details.get("selected_model")
            ),
            None,
        )
        if selected_metrics is None or "accuracy" not in selected_metrics:
            raise ValueError(
                "Classification accuracy is missing from feature_config.json. "
                "Retrain the models to regenerate the evaluation results."
            )
        print(f"Performance: {prediction}")
        print(f"Accuracy: {selected_metrics['accuracy']:.1%} (test set)")
        if details.get("marks_alone_determines_performance_in_dataset"):
            print(
                "Note: the classifier uses Student_Marks; each marks value in this "
                "dataset maps to one Performance label."
            )
    else:
        raise RuntimeError(
            "No trained Performance classifier is configured. "
            "Check the classification section in feature_config.json."
        )


if __name__ == "__main__":
    main()
