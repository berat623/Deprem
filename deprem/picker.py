"""P/S faz seçici: üç PhaseNet modelinin birleşimi (ağırlıklar SeisBench/INSTANCE, GEOFON, STEAD eğitimleri)."""
import os

os.environ["ORT_DISABLE_TELEMETRY"] = "1"       # kitaplık yüklenmeden önce: onnxruntime Microsoft'a kullanım verisi yollamasın
import numpy as np
import onnxruntime as ort
from scipy.signal import butter, sosfilt

from . import config

ort.disable_telemetry_events()                  # Windows'taki karşılığı
N = 3001                                        # 100 Hz'de 30 s
HP = butter(2, 1.0, "hp", fs=100, output="sos")


def _norm(x):
    x = x - x.mean(-1, keepdims=True)
    return (x / (np.abs(x).max(-1, keepdims=True) + 1e-30)).astype(np.float32)


class Picker:
    def __init__(self, threads=int(os.environ.get("PICKER_THREADS", 2))):
        o = ort.SessionOptions()
        o.intra_op_num_threads, o.inter_op_num_threads = threads, 1
        o.add_session_config_entry("session.intra_op.allow_spinning", "0")     # iş beklerken işlemciyi boşa döndürme
        self.m = {k: ort.InferenceSession(str(config.ASSETS / f"{k}.onnx"), o, providers=["CPUExecutionProvider"]) for k in ("instance", "geofon", "stead")}

    def _run(self, name, x):
        return np.concatenate([self.m[name].run(None, {"x": x[i:i + 64]})[0] for i in range(0, len(x), 64)])

    def probs(self, x):
        """x: (B, 3, 3001) Z-K-D hız. → P ve S olasılıkları (B, 3001).
        INSTANCE yakın, GEOFON uzak P'de; STEAD S'de en iyisi (Van ve Elazığ 2026 kayıtlarıyla ölçüldü)."""
        raw, hp = _norm(x), _norm(sosfilt(HP, x - x[..., :1], axis=-1))
        p = np.maximum(self._run("instance", hp)[:, 0], self._run("geofon", raw)[:, 0])
        return p, self._run("stead", hp)[:, 1]


def peaks(p, thr=0.3, sep=100):
    """Olasılık eğrisindeki tepeler: [(pencere başından saniye, olasılık)], `sep` örnek içinde en güçlüsü."""
    if p.max() <= thr:
        return []
    c = np.flatnonzero((p[1:-1] > thr) & (p[1:-1] >= p[:-2]) & (p[1:-1] > p[2:])) + 1
    out = []
    for i in c[np.argsort(-p[c], kind="stable")]:
        if all(abs(i - j) >= sep for j in out):
            out.append(int(i))
    return [(i / 100, float(p[i])) for i in sorted(out)]
