import argparse
import json
import math
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import joblib
import pandas as pd


BASE_DIR = Path(__file__).resolve().parent
ARTIFACTS_DIR = BASE_DIR / "artifacts"
CONFIG_PATH = ARTIFACTS_DIR / "feature_config.json"
INPUT_KEYS = {
    "Study_Hours": "Study_Hours",
    "Phone_Usage": "Phone_Usage",
    "Sleep_Hours": "Sleep_Hours",
    "Attendance": "Attendance",
}


def load_saved_model():
    if not CONFIG_PATH.is_file():
        raise FileNotFoundError(f"Model configuration not found: {CONFIG_PATH}")

    with CONFIG_PATH.open(encoding="utf-8") as file:
        config = json.load(file)
    regression = config.get("targets", {}).get("regression")
    if not regression:
        raise ValueError("No trained marks regression model is configured.")

    model_path = ARTIFACTS_DIR / regression["best_model_path"]
    if not model_path.is_file():
        raise FileNotFoundError(f"Trained regression model not found: {model_path}")

    selected_metrics = next(
        (
            metrics
            for metrics in regression.get("metrics", [])
            if metrics.get("model") == regression.get("selected_model")
        ),
        None,
    )
    if selected_metrics is None or "mae" not in selected_metrics:
        raise ValueError("The selected model's test MAE is missing from the config.")

    model = joblib.load(model_path)
    info = {
        "model_name": regression["selected_model"],
        "test_mae": float(selected_metrics["mae"]),
        "testing_rows": int(regression["testing_rows"]),
        "training_csv": Path(config["source_csv"]).name,
        "features": regression["features"],
    }
    return model, info


def validate_inputs(payload):
    if not isinstance(payload, dict):
        raise ValueError("Expected a JSON object with student feature values.")

    feature_values = {}
    for feature, key in INPUT_KEYS.items():
        value = payload.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{key} must be a number.")
        if not math.isfinite(value):
            raise ValueError(f"{key} must be a finite number.")
        if feature == "Attendance":
            if not 0 <= value <= 100:
                raise ValueError("Attendance must be between 0 and 100 percent.")
        elif not 0 <= value <= 24:
            raise ValueError(f"{key} must be between 0 and 24 hours.")
        feature_values[feature] = float(value)
    return feature_values


def performance_from_marks(marks):
    if marks >= 85:
        return "Excellent"
    if marks >= 70:
        return "Good"
    if marks >= 50:
        return "Average"
    return "Poor"


class DashboardHandler(SimpleHTTPRequestHandler):
    model = None
    model_info = None

    def send_json(self, status_code, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urlparse(self.path).path == "/api/model-info":
            self.send_json(200, self.model_info)
            return
        super().do_GET()

    def do_POST(self):
        if urlparse(self.path).path != "/api/predict":
            self.send_json(404, {"error": "API endpoint not found."})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"error": "Invalid request body length."})
            return
        if content_length <= 0 or content_length > 16384:
            self.send_json(413, {"error": "Request must contain a small JSON body."})
            return

        try:
            payload = json.loads(self.rfile.read(content_length).decode("utf-8"))
            values = validate_inputs(payload)
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
            self.send_json(400, {"error": str(error)})
            return

        model_input = pd.DataFrame(
            [{feature: values[feature] for feature in self.model_info["features"]}],
            columns=self.model_info["features"],
        )
        try:
            predicted_marks = float(self.model.predict(model_input)[0])
        except (AttributeError, RuntimeError, TypeError, ValueError) as error:
            self.log_error("Model prediction failed: %s", error)
            self.send_json(500, {"error": "The saved model could not make a prediction."})
            return
        if not math.isfinite(predicted_marks):
            self.send_json(500, {"error": "The saved model returned an invalid prediction."})
            return

        self.send_json(
            200,
            {
                "predicted_marks": predicted_marks,
                "performance": performance_from_marks(predicted_marks),
                "model_name": self.model_info["model_name"],
                "test_mae": self.model_info["test_mae"],
            },
        )


def main():
    parser = argparse.ArgumentParser(
        description="Serve the student dashboard and local saved-model prediction API."
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    model, model_info = load_saved_model()
    DashboardHandler.model = model
    DashboardHandler.model_info = model_info
    handler = partial(DashboardHandler, directory=str(BASE_DIR))
    server = ThreadingHTTPServer((args.host, args.port), handler)
    print(f"Dashboard is running at http://{args.host}:{args.port}")
    print(
        f"Loaded {model_info['model_name']} trained on {model_info['training_csv']} "
        f"(test MAE: {model_info['test_mae']:.2f} marks). Press Ctrl+C to stop."
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping dashboard server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
