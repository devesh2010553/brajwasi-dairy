import { readFileSync } from "node:fs";
import { brand } from "./messages.js";
export function pwa(app, config) {
  const html = readFileSync("public/index.html", "utf8");
  app.get(["/adminbd", "/adminbd/"], (_, res) =>
    res
      .type("html")
      .send(
        html
          .replace("/dairy.webmanifest", "/admin.webmanifest")
          .replace("<title>Brajwasi Dairy", "<title>Brajwasi Dairy Admin"),
      ),
  );
  for (const admin of [true, false]) {
    const start = admin ? "/adminbd" : "/";
    app.get(admin ? "/admin.webmanifest" : "/dairy.webmanifest", (_, res) =>
      res.type("application/manifest+json").send(
        JSON.stringify({
          id: start,
          start_url: start,
          scope: start,
          name: brand + (admin ? " Admin" : ""),
          short_name: admin ? "BD Admin" : brand,
          display: "standalone",
          theme_color: "#087a65",
          background_color: "#f6f8fa",
          icons: [192, 512]
            .map((n) => ({
              src: "/cow-" + n + ".png",
              sizes: n + "x" + n,
              type: "image/png",
              purpose: "any",
            }))
            .concat({
              src: "/cow-mask.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            }),
        }),
      ),
    );
  }
  for (const n of [192, 512, "mask"]) {
    const icon = Buffer.from(
      readFileSync("icons/" + n + ".txt", "utf8"),
      "base64",
    );
    app.get(["/cow-" + n + ".png", "/icon-" + n + ".png"], (_, res) =>
      res.type("png").send(icon),
    );
  }
  app.get("/sw.js", (_, res) =>
    res
      .set("Cache-Control", "no-cache")
      .type("js")
      .send(
        "const WEB_CONFIG=" +
          JSON.stringify(config) +
          ";" +
          readFileSync("worker.js", "utf8"),
      ),
  );
}
