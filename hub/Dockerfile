FROM alpine:3.20

RUN apk add --no-cache python3 py3-cryptography libqrencode-tools

WORKDIR /app
COPY server.py db.py crypto_v1.py mailer.py ratelimit.py totp.py guide.html admin.html ./

EXPOSE 8080
CMD ["python3", "-u", "server.py"]
