# The redirect service (./serve.ts) for a host that answers HTTPS itself. Built
# from packages/, taking only the modules it loads.
FROM denoland/deno:2.9.8
WORKDIR /code
RUN mkdir -p fp redirect && chmod 755 /code fp redirect
RUN echo '{"imports":{"@yaks/fp":"./fp/mod.ts"}}' > deno.json
COPY --chmod=644 fp/mod.ts fp/bites.ts ./fp/
COPY --chmod=644 redirect/mod.ts redirect/serve.ts redirect/storage.ts redirect/google.ts redirect/certificates.ts redirect/reach.ts ./redirect/
RUN deno cache redirect/serve.ts
USER deno
ENV HOST=0.0.0.0
EXPOSE 8080
CMD ["deno", "run", "--cached-only", "--allow-net", "--allow-env", "--allow-read", "--allow-write", "redirect/serve.ts"]
