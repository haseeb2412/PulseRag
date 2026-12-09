import app from "./server.js";

const PORT = Number(process.env.PORT || 4000);

app.listen(PORT, () => {
  console.log(`PulseRAG API running on http://localhost:${PORT}`);
});
