export function AboutPage() {
  return (
    <div className="info-page">
      <div className="info-hero about-hero">
        <p className="eyebrow">THE IDEA</p>
        <h2>Make a folder of documents feel like a conversation.</h2>
        <p>PulseRAG turns PDFs and text files into a searchable knowledge base. Ask a question in everyday language and get an answer grounded in relevant passages from your files.</p>
        <div className="hero-tags"><span>Private knowledge base</span><span>Visible processing steps</span><span>Source-aware answers</span></div>
      </div>

      <section className="info-section">
        <div className="section-intro"><p className="eyebrow">WHY IT IS USEFUL</p><h3>Less hunting. More understanding.</h3><p>It helps when information is spread across long documents and you need a quick answer with context.</p></div>
        <div className="benefit-grid">
          <article className="benefit-card"><span>01</span><h4>Ask in your own words</h4><p>You do not need to remember which file or page contains the detail.</p></article>
          <article className="benefit-card"><span>02</span><h4>Answers use your files</h4><p>The system retrieves relevant passages first and uses them as context for the answer.</p></article>
          <article className="benefit-card"><span>03</span><h4>See how it got there</h4><p>Watch upload progress, the retrieval steps, and the passages used in the response.</p></article>
        </div>
      </section>

      <section className="info-section logic-section">
        <div className="section-intro"><p className="eyebrow">THE SIMPLE LOGIC</p><h3>Prepare once, search many times.</h3></div>
        <ol className="logic-list">
          <li><span>1</span><div><strong>Upload and identify</strong><p>The API fingerprints the file and skips identical content.</p></div></li>
          <li><span>2</span><div><strong>Prepare the document</strong><p>The API extracts text, divides it into passages, creates embeddings, and saves progress as it works.</p></div></li>
          <li><span>3</span><div><strong>Find relevant context</strong><p>A question is embedded and compared with saved passage vectors.</p></div></li>
          <li><span>4</span><div><strong>Answer with sources</strong><p>The AI gets the best context and returns an answer, or a fallback if the matches are weak.</p></div></li>
        </ol>
      </section>
    </div>
  );
}
