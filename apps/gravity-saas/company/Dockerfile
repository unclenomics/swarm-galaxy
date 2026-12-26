FROM python:3.12-slim
WORKDIR /app
COPY company/requirements.txt /tmp/company-requirements.txt
RUN pip install --no-cache-dir -r /tmp/company-requirements.txt
COPY styles.css .
COPY company ./company
USER 10000:10000
CMD ["gunicorn", "--bind=0.0.0.0:8080", "--workers=2", "company.app:hosted()"]
