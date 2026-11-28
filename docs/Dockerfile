# The Accounts website: static files served by nginx
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html privacy.html changelog.json icon.svg /usr/share/nginx/html/
COPY screenshots /usr/share/nginx/html/screenshots
EXPOSE 80
