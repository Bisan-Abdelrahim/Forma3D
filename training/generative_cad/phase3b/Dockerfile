FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3
RUN apt-get update && apt-get install -y --no-install-recommends openscad=2021.01-6 \
    && rm -rf /var/lib/apt/lists/* \
    && python -m pip install --no-cache-dir numpy==2.4.6 scipy==1.18.1 trimesh==5.2.2
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
