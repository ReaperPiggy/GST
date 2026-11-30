# Optional AI understanding service for BolBill (started with: docker compose --profile ai up --build)
FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .

ENV PYTHONUNBUFFERED=1
EXPOSE 8787
CMD ["python", "server.py", "--port", "8787"]
