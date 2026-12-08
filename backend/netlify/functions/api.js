import express from "express";
import serverless from "serverless-http";
import app from "../../api/index.js";

const netlifyApp = express();

// Strip Netlify Functions base path so Express routes work both directly and via /* redirects
netlifyApp.use((req, _res, next) => {
  if (req.url.startsWith("/.netlify/functions/api")) {
    req.url = req.url.slice("/.netlify/functions/api".length) || "/";
  }
  next();
});

netlifyApp.use(app);

export const handler = serverless(netlifyApp);
