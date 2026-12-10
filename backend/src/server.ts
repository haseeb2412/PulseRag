import express from "express";
import api from "./api/server.js";

const app = express();
app.use(api);

export default app;

// commit
