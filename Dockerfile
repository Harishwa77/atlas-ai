FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY backend/requirements.txt backend/requirements-ocr.txt /app/backend/
RUN pip install --no-cache-dir -r /app/backend/requirements.txt -r /app/backend/requirements-ocr.txt
COPY backend /app/backend
COPY ml /app/ml
RUN mkdir -p /app/data
ENV PYTHONPATH=/app
EXPOSE 8000
