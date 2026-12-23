# Quickstart: Landing and Get Started (F-08)

1. `pnpm test`: page, copy button, links to documents, metadata. `pnpm test:links`: external links (needs network).
2. `pnpm build`: `/`, `/robots.txt` and `/sitemap.xml` appear as static (`○`).
3. `pnpm start`, open `http://localhost:3000`:
   - 360, 390, 768 and 1280 px, light and dark (`d` switches): nothing overflows, no section is taller than the screen.
   - Tab through the page: focus is always visible. Copy a command with the keyboard and paste it.
   - *Launch app* opens `/login`.
4. `curl -s localhost:3000/login | grep -o '<meta name="robots"[^>]*>'` shows `noindex`; the same on `/` shows nothing.
5. Lighthouse on mobile: accessibility and SEO ≥ 95.
6. In an empty folder, run the four commands of the page and open the app.
