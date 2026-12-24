import numpy as np
import pytest
from deprem import intensity, magnitude as mg

FS = 100


def burst(amp_disp, f, n=6000, i0=3000, kind="vel"):
    """5 s süren, bilinen yer değiştirme genlikli (m) sinüs → hız ya da ivme."""
    t = (np.arange(n) - i0) / FS; w = 2 * np.pi * f
    env = np.clip(np.minimum(t / .5, (5 - t) / .5), 0, 1)
    k = w if kind == "vel" else w * w
    x = np.zeros((3, n)); x[1] = amp_disp * k * env * np.cos(w * t); x[2] = x[1]
    return x + np.random.default_rng(0).normal(0, 1e-9, x.shape)


@pytest.mark.parametrize("kind", ["vel", "acc"])
def test_wood_anderson_amplitude_of_known_displacement(kind):
    f, a = 5.0, 1e-6
    r = (f / 1.25) ** 2; expect = a * 1e3 * 2080 * r / np.hypot(1 - r, 2 * .7 * f / 1.25)      # kuramsal WA genliği, mm
    amp, snr = mg.wa_amplitude(burst(a, f, kind=kind), kind, 2000, 2900, 4000, hp=0.5)
    assert amp == pytest.approx(expect, rel=0.05) and snr > 100


def test_richter_definition_1mm_at_100km_is_magnitude_3():
    assert mg.ml(1.0, 100.0) == pytest.approx(3.0)


def test_noise_only_record_yields_no_magnitude():
    x = np.random.default_rng(1).normal(0, 1e-7, (3, 6000))
    assert mg.wa_amplitude(x, "vel", 2000, 2900, 4000, hp=0.5)[1] < 2.5


def test_the_start_up_of_the_filter_is_not_taken_for_noise():
    """4 saniyelik deniz dalgaları üstünde açıkça görünen S: pencere başındaki sarsıntı gürültüyü birkaç kat büyük gösteriyordu."""
    t = np.arange(5000) / FS
    x = np.tile(1e-6 * np.sin(np.pi / 2 * t) + 4e-7 * np.sin(6 * np.pi * t) * ((t > 30) & (t < 33)), (3, 1))
    for hp in (0.5, 1.0):
        assert mg.wa_amplitude(x, "vel", 2000, 2900, 4000, hp)[1] > mg.SNR


def test_network_magnitude_ignores_broken_station():
    m, s, n = mg.network([(50, x) for x in (4.1, 4.0, 4.2, 4.1, 3.9, 6.8)])
    assert m == pytest.approx(4.06, abs=0.05) and n == 5 and s < 0.2
    assert mg.network([]) is None


def test_many_distant_stations_do_not_pull_the_magnitude_down():
    """Muradiye (Van), 23.12.2026 20:41:35, Kandilli 3,3: 200 km'den uzaktaki on istasyon yarım birim eksik ölçüyor, ortalamayı 2,9'a indiriyordu."""
    near = zip((28, 56, 91, 94, 101, 123, 151, 170, 190), (3.5, 3.2, 3.0, 2.9, 3.4, 3.1, 3.0, 3.4, 3.0))
    far = zip(range(205, 300, 9), (2.8, 2.5, 2.7, 2.8, 2.7, 2.6, 2.5, 2.8, 2.8, 2.4))
    m, _, n = mg.network([*far, *near])
    assert m == pytest.approx(3.19, abs=0.02) and n == 8


def test_accelerometers_on_town_soil_do_not_raise_the_magnitude():
    """Rodos açığı, 23.12.2026 19:40:38 M3,2: kasabalardaki ivmeölçerler tek başlarına 0,5–0,8 birim yüksek ölçtü."""
    def row(d, ml, town=False):
        return dict(d=d, ml=ml, town=town, stage="S", stray=False)
    town, rock = [row(42, 3.9, True), row(42, 4.0, True), row(52, 3.7, True), row(54, 4.0, True)], [row(60, 3.2), row(80, 3.1), row(120, 3.3)]
    assert mg.network(mg.chosen(town + rock))[0] == pytest.approx(3.2, abs=0.05)
    assert len(mg.chosen(town + rock[:2])) == 6                                  # üç hızölçer yoksa eldekilerin hepsi
    assert len(mg.chosen(town + [row(d, 2.8) for d in (210, 230, 260)])) == 7    # 200 km'den uzaktakiler de eksik ölçer
    assert mg.chosen([row(50, 3.0) | dict(stage="P"), row(60, None), row(70, 3.0) | dict(stray=True)]) == []


def test_intensity_prediction_matches_published_equation():
    assert intensity.predict(6.0, 20.0) == pytest.approx(6.405, abs=0.01)     # Allen vd. 2012, elle hesap
    assert intensity.predict(6.0, 100.0) < intensity.predict(6.0, 50.0) < intensity.predict(7.0, 50.0)
    assert intensity.predict(2.0, 300.0) == 1.0


def test_ground_motion_to_intensity_and_radius():
    assert intensity.from_motion(100.0, None) == pytest.approx(7.90, abs=0.01)
    assert intensity.from_motion(None, 10.0) == pytest.approx(7.013, abs=0.01)
    r = intensity.radius(5.5, 10.0, 4.0)
    assert intensity.predict(5.5, np.hypot(r, 10)) == pytest.approx(4.0, abs=0.02)
    assert intensity.radius(2.0, 10.0, 5.0) == 0.0
    assert intensity.roman(6.4) == "VI" and intensity.roman(1.0) == "I"


def test_first_seconds_of_p_predict_the_s_wave_magnitude():
    """Gerçek kayıtlarda S (yatay) genliği, P'nin (düşey) ilk 3 saniyesinin ~10^0,78 katıdır; süre uzadıkça fark azalır."""
    t = np.arange(6000) / 100
    x = np.zeros((3, 6000))
    x[0] = 1e-6 * np.sin(2 * np.pi * 3 * t) * (t > 20)
    x[1:] = 1e-6 * 10**0.78 * np.sin(2 * np.pi * 3 * t) * (t > 32)
    amp, _ = mg.wa_amplitude(x, "vel", 2000, 3150, 4500, 1.0)
    assert mg.p_ml(x[0], "vel", 2000, 3.0, 1.0, 80) == pytest.approx(mg.ml(amp, 80), abs=0.06)
    assert mg.p_ml(x[0], "vel", 2000, 8.0, 1.0, 80) < mg.p_ml(x[0], "vel", 2000, 3.0, 1.0, 80)
    assert mg.p_ml(x[0], "vel", 2000, 1.0, 1.0, 80) is None                      # 2 saniyeden kısa pencere güvenilmez


def test_weak_motion_has_plausible_intensity():
    """Zayıf harekette Türkiye bağıntısı geçerlilik dışıdır (0,1 cm/s için MMI < 0 verir)."""
    assert 2.0 < intensity.from_motion(5.5, 0.105) < 3.3
    assert intensity.from_motion(0.2, 0.01) < 1.5


def test_waves_of_another_earthquake_at_distant_stations_do_not_inflate_a_small_magnitude():
    """21.12.2026 20:25:02 Ekinözü M1,3: 136 km'den uzakta ölçülenler, 40 s sonraki M2,3'ün dalgalarıydı."""
    assert mg.network([(24, 1.51), (137, 2.86), (145, 1.69), (198, 2.46), (208, 2.55)])[0] < 1.7
