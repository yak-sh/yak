FROM python:3.14.6-slim AS weights
WORKDIR /models
RUN pip install --no-cache-dir onnx==1.21.0
COPY face/model.py face/yunet.json ./
RUN python model.py
ADD --checksum=sha256:a7933ea5330113b01c9b60351d8f4c33003f145d8470ac5f0e52ee2effe25c60 https://huggingface.co/fal/AuraFace-v1/resolve/af6d057c9b0ec4071d4c49c80e3539258798b609/glintr100.onnx ./auraface.onnx

FROM node:24.16.0-bookworm-slim
WORKDIR /code
COPY outside/package.json outside/mod.ts outside/http.ts ./outside/
COPY fp/package.json fp/mod.ts ./fp/
COPY onnx/package.json onnx/package-lock.json ./onnx/
RUN cd onnx && npm ci --omit=dev --ignore-scripts \
  && cd .. && mkdir -p node_modules/@yaks \
  && ln -s ../../onnx node_modules/@yaks/onnx \
  && ln -s ../../fp node_modules/@yaks/fp
COPY onnx/*.ts ./onnx/
COPY face/*.ts face/package.json face/yunet.json ./face/
COPY --from=weights --chmod=0444 /models/*.onnx ./face/
USER node
EXPOSE 8080
CMD ["node", "/code/face/serve.ts"]
