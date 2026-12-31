# The redirect service (./serve.ts) for a host that answers HTTPS itself. Built
# from packages/, taking only the modules it loads.
FROM denoland/deno:2.9.8
WORKDIR /code
RUN echo '{"imports":{"@yaks/fp":"./fp/mod.ts"}}' > deno.json
COPY fp/mod.ts fp/bites.ts ./fp/
COPY redirect/mod.ts redirect/serve.ts redirect/storage.ts ./redirect/
RUN deno cache redirect/serve.ts
USER deno
ENV HOST=0.0.0.0
EXPOSE 8080
CMD ["deno", "run", "--cached-only", "--allow-net", "--allow-env", "--allow-read", "--allow-write", "redirect/serve.ts"]
