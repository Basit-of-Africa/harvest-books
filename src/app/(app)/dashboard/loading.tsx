export default function Loading() {
  return (
    <div className="wrap" aria-busy="true">
      <span className="sr-only" role="status">Loading the monthly summary</span>
      <div className="head"><div className="titles"><h1>Monthly summary</h1></div></div>
      <div className="figs" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="fig"><span className="skel ico-s" /><span className="skel line-s" /><span className="skel line-l" /><span className="skel line-s" /></div>
        ))}
      </div>
      <div className="cols" aria-hidden="true">
        <section className="panel"><span className="skel line-s" style={{ display: "block", marginBottom: 16 }} /><div className="skel block" /></section>
        <section className="panel"><span className="skel line-s" style={{ display: "block", marginBottom: 16 }} /><div className="skel block" /></section>
      </div>
    </div>
  );
}
