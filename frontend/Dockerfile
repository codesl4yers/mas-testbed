# --- Etapa de construcción -------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app

# Las dependencias se instalan aparte para aprovechar la caché de capas.
COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY . .

# Vite incrusta estas variables en el bundle: deben llegar como build-args
# (en Coolify, variables marcadas como «Buildtime»).
ARG VITE_ENDPOINT_AGENTE
ARG VITE_MODO_DEMO=false
ENV VITE_ENDPOINT_AGENTE=$VITE_ENDPOINT_AGENTE \
    VITE_MODO_DEMO=$VITE_MODO_DEMO
RUN test -n "$VITE_ENDPOINT_AGENTE" || [ "$VITE_MODO_DEMO" = "true" ] \
    || (echo "Falta el build-arg VITE_ENDPOINT_AGENTE" && exit 1)
RUN npm run build

# --- Etapa de servicio -----------------------------------------------------
FROM nginx:1.27-alpine

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Único puerto HTTP expuesto por el contenedor (Sección A.4).
EXPOSE 3000

# Healthcheck simple para que Coolify sepa que el contenedor está vivo.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1:3000/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
