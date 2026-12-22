import numpy as np
import pytest
from deprem.picker import Picker, peaks


@pytest.fixture(scope="module")
def picker():
    return Picker()


def synthetic(tp, ts, n=3001, amp=30, seed=0):
    """Gürültü + P (dikeyde güçlü) + S (yatayda güçlü) sönümlü paketleri."""
    g = np.random.default_rng(seed); t = np.arange(n) / 100; x = g.normal(0, 1, (3, n))
    for t0, w, f in ((tp, (1, .35, .35), 7), (ts, (.8, 2.6, 2.6), 4)):
        env = np.where(t >= t0, np.exp(-(t - t0) / 1.6), 0)
        for c in range(3):
            x[c] += amp * w[c] * env * np.sin(2 * np.pi * f * (t - t0) + c) * (1 + .3 * g.normal(size=n))
    return x.astype("f4")


def test_finds_p_and_s_on_clear_arrivals(picker):
    P, S = picker.probs(synthetic(10, 16)[None])
    p, s = peaks(P[0]), peaks(S[0])
    assert any(abs(t - 10) < 0.3 and q > 0.5 for t, q in p)
    assert any(abs(t - 16) < 0.6 for t, q in s)


def test_pure_noise_gives_no_picks(picker):
    X = np.random.default_rng(1).normal(0, 1, (16, 3, 3001)).astype("f4")
    P, S = picker.probs(X)
    assert not any(peaks(x) for x in P) and not any(peaks(x) for x in S)


def test_scale_invariance_and_dead_channel(picker):
    x = synthetic(10, 16)
    a = picker.probs(x[None])[0]; b = picker.probs(x[None] * 1e-9)[0]
    np.testing.assert_allclose(a, b, atol=1e-3)
    x[1:] = 0
    assert np.isfinite(picker.probs(x[None])[0]).all()


def test_peaks_keeps_strongest_within_one_second():
    p = np.zeros(3001); p[1000] = .5; p[1050] = .8; p[2000] = .4
    assert [(round(t, 2), q) for t, q in peaks(p)] == [(10.5, .8), (20.0, .4)]
