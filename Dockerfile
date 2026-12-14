FROM node:22-bookworm-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.11.0 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/web/package.json apps/web/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY . .
# Install after the copy. A host node_modules tree is pnpm symlinks from the
# Mac; if one is copied it replaces this image's Linux links and Next cannot
# resolve packages such as inngest. Delete any that arrived, then install here.
RUN find . -type d \( -name node_modules -o -name .next \) -prune -exec rm -rf {} + \
 && pnpm install --frozen-lockfile \
 && pnpm --filter web build
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
EXPOSE 3000
WORKDIR /app/apps/web
CMD ["pnpm", "start"]
