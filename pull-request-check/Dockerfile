# The clean copy a pull request is checked in. Nothing here holds a credential.
FROM node:22-bookworm@sha256:9e8b1147e80ab337b0f2f41bfac690fea276ca07260da6131096cee403152d63
# Vite bundles ESM configs under the nearest node_modules. Without one it
# writes next to the config, which is read-only during both replays.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3-venv python3-pip jq ripgrep \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@10 \
  && mkdir -p /workspace/orgx-checks /workspace/node_modules/.vite-temp
WORKDIR /workspace
CMD ["sleep", "infinity"]
