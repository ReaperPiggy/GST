# BolBill is a zero-dependency static web app: no build step, no npm install.
# nginx serves the files on port 3000.
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html manifest.webmanifest icon.svg tests.html /usr/share/nginx/html/
COPY src /usr/share/nginx/html/src
COPY tests /usr/share/nginx/html/tests

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
