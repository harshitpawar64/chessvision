import random
import sys
import time
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from statistics import fmean, median

import numpy as np
from dataset import ChessPieceDataset
from transforms import Scenario, generate_sample

from chessvision import PieceClassifier
from chessvision.constants import PIECE_CLASSES, SQUARE_SIZE

_SAMPLES_PER_CLASS = 100
_SEED = 42
_BATCH_SIZE = 64
_TOP_CONFUSIONS = 10


@dataclass(frozen=True, slots=True)
class SampleResult:
    true_label: str
    predicted_label: str
    confidence: float

    @property
    def correct(self) -> bool:
        return self.true_label == self.predicted_label


def _benchmark_latency_ms(
    classifier: PieceClassifier, runs: int = 10
) -> tuple[float, float]:
    dummy_batch = np.random.default_rng(0).random(
        (_BATCH_SIZE, 3, SQUARE_SIZE, SQUARE_SIZE), dtype=np.float32
    )
    classifier.net.setInput(dummy_batch)
    classifier.net.forward()

    durations_ms = []
    for _ in range(runs):
        start_time = time.perf_counter()
        classifier.net.setInput(dummy_batch)
        classifier.net.forward()
        durations_ms.append((time.perf_counter() - start_time) * 1000)

    return median(durations_ms), min(durations_ms)


def _print_report(results: list[SampleResult]) -> None:
    total = len(results)
    correct = sum(result.correct for result in results)
    mean_confidence = fmean(result.confidence for result in results)
    print(
        f"Overall: {correct / total:.2%} ({correct}/{total}, {total - correct} errors, "
        f"mean confidence: {mean_confidence:.2%})\n"
    )

    by_class = defaultdict(list)
    confusions = Counter()
    for result in results:
        by_class[result.true_label].append(result)
        if not result.correct:
            confusions[(result.true_label, result.predicted_label)] += 1

    class_stats = []
    for label, items in by_class.items():
        class_correct = sum(result.correct for result in items)
        class_stats.append(
            (
                label,
                class_correct / len(items),
                class_correct,
                len(items),
                fmean(result.confidence for result in items),
            )
        )
    class_stats.sort(key=lambda row: row[1])
    print("Per-class accuracy (weakest first):")
    print(f"  {'Class':<6} {'Accuracy':>10} {'Correct':>9} {'Confidence':>12}")
    for label, accuracy, class_correct, class_total, class_confidence in class_stats:
        print(
            f"  {label:<6} {accuracy:>10.2%} {f'{class_correct}/{class_total}':>9} {class_confidence:>12.2%}"
        )
    print()

    if confusions:
        print(f"Top {min(_TOP_CONFUSIONS, len(confusions))} confusions:")
        for (true_label, predicted_label), count in confusions.most_common(
            _TOP_CONFUSIONS
        ):
            print(f"  {true_label:<5} -> {predicted_label:<5}: {count}")
    else:
        print("No misclassifications!")


def evaluate(model_path: Path | str | None = None) -> None:
    classifier = PieceClassifier(model_path=model_path)
    resolved_model_path = Path(classifier.model_path)
    size_mb = resolved_model_path.stat().st_size / (1024 * 1024)
    median_ms, min_ms = _benchmark_latency_ms(classifier)
    print(f"Model: {resolved_model_path} ({size_mb:.2f} MB)")
    print(
        f"CPU Latency (batch={_BATCH_SIZE}): median={median_ms:.1f} ms, min={min_ms:.1f} ms\n"
    )

    dataset = ChessPieceDataset()
    all_results = []

    print("Results:")
    print(f"  {'Scenario':<12} {'Accuracy':>10} {'Confidence':>12} {'Errors':>10}")
    for scenario_index, scenario in enumerate(Scenario):
        rng = random.Random(_SEED + scenario_index * 1009)
        images = []
        labels = []

        for label in PIECE_CLASSES:
            for _ in range(_SAMPLES_PER_CLASS):
                images.append(
                    generate_sample(
                        scenario, label, dataset.backgrounds, dataset.pieces, rng
                    )
                )
                labels.append(label)

        predictions = []
        for start in range(0, len(images), _BATCH_SIZE):
            predictions.extend(
                classifier.predict_squares(images[start : start + _BATCH_SIZE])
            )

        scenario_results = [
            SampleResult(
                true_label=true_label,
                predicted_label=prediction.label,
                confidence=prediction.confidence,
            )
            for true_label, prediction in zip(labels, predictions, strict=True)
        ]
        all_results.extend(scenario_results)

        correct = sum(result.correct for result in scenario_results)
        total = len(scenario_results)
        mean_confidence = fmean(result.confidence for result in scenario_results)
        print(
            f"  {scenario:<12} {correct / total:>10.2%} {mean_confidence:>12.2%} {f'{total - correct}/{total}':>10}"
        )
    print()

    _print_report(all_results)


if __name__ == "__main__":
    evaluate(sys.argv[1] if len(sys.argv) > 1 else None)
