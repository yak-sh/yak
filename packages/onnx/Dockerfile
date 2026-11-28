FROM python:3.14.6-slim AS weights
WORKDIR /models
RUN pip install --no-cache-dir onnx==1.21.0
COPY face/model.py face/yunet.json ./
RUN python model.py

FROM node:24.16.0-bookworm-slim
WORKDIR /code
COPY onnx/package.json onnx/package-lock.json ./onnx/
RUN cd onnx && npm ci --omit=dev --ignore-scripts \
  && cd .. && mkdir -p node_modules/@yaks \
  && ln -s ../../onnx node_modules/@yaks/onnx
COPY onnx/*.ts ./onnx/
COPY face/*.ts face/package.json face/yunet.json ./face/
COPY --from=weights /models/yunet-boxes.onnx ./face/
USER node
EXPOSE 8080
CMD ["node", "/code/face/serve.ts"]
