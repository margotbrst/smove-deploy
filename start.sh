#!/bin/sh
# GraphHopper in the background (loads the prebuilt Turin graph in a few seconds), API in front on :7860.
java ${JAVA_OPTS:--Xmx300m -XX:+UseSerialGC -XX:MaxMetaspaceSize=96m} -jar /app/graphhopper/graphhopper-web.jar server /app/graphhopper/config.yml > /tmp/graphhopper.log 2>&1 &
exec node /app/dist/server.mjs
