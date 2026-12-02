FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jre-headless curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ADD https://repo1.maven.org/maven2/com/graphhopper/graphhopper-web/10.0/graphhopper-web-10.0.jar /app/graphhopper/graphhopper-web.jar
COPY graphhopper/ /app/graphhopper/
RUN java -Xmx2g -jar /app/graphhopper/graphhopper-web.jar import /app/graphhopper/config.yml
COPY dist/ /app/dist/
COPY web/ /app/web/
COPY data/ /app/data/
COPY start.sh /app/start.sh
RUN chmod +x /app/start.sh && mkdir -p /app/data/raw && chown -R 1000:1000 /app
USER 1000
ENV NODE_ENV=production API_PORT=7860 GRAPHHOPPER_URL=http://127.0.0.1:8989 \
    SMOVE_DATA_DIR=/app/data SMOVE_WEB_DIR=/app/web SMOVE_SHARED_JS=/app/web/shared.js
EXPOSE 7860
CMD ["/app/start.sh"]
