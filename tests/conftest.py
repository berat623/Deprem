import numpy as np
import pymseed


def record(net, sta, loc, cha, t0, sps, data, version=2):
    """Tek miniSEED kaydı üretir (test verisi)."""
    r = pymseed.MS3Record()
    r.sourceid = pymseed.nslc2sourceid(net, sta, loc, cha)
    r.formatversion, r.reclen, r.samprate, r.encoding = version, 512 if version == 2 else 4096, sps, pymseed.DataEncoding.STEIM2
    r.starttime = int(round(t0 * 1e9))
    return next(iter(r.generate(np.asarray(data, np.int32), "i")))
