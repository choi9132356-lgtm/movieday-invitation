FROM python:3.12-slim
WORKDIR /worker
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*
COPY render-worker/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY render-worker/worker.py ./worker.py
COPY render-worker/engine_src ./engine_src
ENV WEDDING_ENGINE_ROOT=/worker/engine_src
ENV RENDER_MODE=auto
CMD ["python3", "worker.py"]
