FROM python:3.12-slim
# çözümler GitHub deposuna git ve ssh ile yazılır
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY deprem deprem
# numba derlemelerini imaja göm: ilk açılış hızlı olsun, salt-okunur sistemde de çalışsın
ENV PYTHONUNBUFFERED=1 PYTHONUTF8=1 DEPREM_DATA=/veri NUMBA_CACHE_DIR=/app/.numba
RUN python -c "from deprem.associate import Associator; from deprem import stations, ttimes; Associator(stations.load(), ttimes.build_table())" \
 && useradd --system --uid 10001 deprem && mkdir /veri && chown -R deprem /veri /app/.numba
USER deprem
VOLUME /veri
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=3m --retries=4 \
  CMD python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/healthz', timeout=4)"
CMD ["python", "-m", "deprem"]
