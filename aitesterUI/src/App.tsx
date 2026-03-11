import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";

const API_BASE = "https://apitester-2eux.onrender.com";

interface Job {
  job_id: string;
  status: string;
  spec_url: string;
  test_count: number;
  passed: number;
  failed: number;
  pass_rate: string;
  created_at: string;
}

interface TestResult {
  method: string;
  path: string;
  body: any;
  expected_status: number;
  actual_status: number;
  passed: boolean;
  failure_message: string;
}

function App() {
  const [specUrl, setSpecUrl] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [details, setDetails] = useState<TestResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [polling, setPolling] = useState<string | null>(null);
  const [tab, setTab] = useState<"results" | "details">("results");
  const [error, setError] = useState<string | null>(null);

  const fetchJobs = async () => {
    try {
      const res = await fetch(`${API_BASE}/jobs`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      console.log("Jobs response:", data);
      // handle both {jobs: [...]} and direct array
      setJobs(Array.isArray(data) ? data : data.jobs || []);
    } catch (e: any) {
      console.error("fetchJobs error:", e);
      setError(`Failed to load jobs: ${e.message}`);
    }
  };

  useEffect(() => {
    fetchJobs();
    const interval = setInterval(fetchJobs, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!polling) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/test/${polling}`);
        const data = await res.json();
        console.log("Poll response:", data);
        setJobs((prev) =>
          prev.map((j) => (j.job_id === polling ? { ...j, ...data } : j)),
        );
        if (selectedJob?.job_id === polling) {
          setSelectedJob((prev) => ({ ...prev!, ...data }));
        }
        if (data.status === "completed" || data.status === "failed") {
          setPolling(null);
          setLoading(false);
          // refresh details if this job is selected
          if (selectedJob?.job_id === polling) {
            fetchDetails(polling);
          }
        }
      } catch (e) {
        console.error("Poll error:", e);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [polling, selectedJob]);

  const fetchDetails = async (jobId: string) => {
    try {
      const res = await fetch(`${API_BASE}/test/${jobId}/details`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      console.log("Details response:", data);
      setDetails(Array.isArray(data) ? data : data.results || []);
    } catch (e) {
      console.error("fetchDetails error:", e);
    }
  };

  const createTest = async () => {
    if (!specUrl.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `${API_BASE}/test?spec_url=${encodeURIComponent(specUrl)}`,
        { method: "POST" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      console.log("Create test response:", data);
      setPolling(data.job_id);
      setSpecUrl("");
      await fetchJobs();
    } catch (e: any) {
      console.error("createTest error:", e);
      setError(`Failed to create test: ${e.message}`);
      setLoading(false);
    }
  };

  const selectJob = async (job: Job) => {
    setSelectedJob(job);
    setTab("results");
    setDetails([]);
    await fetchDetails(job.job_id);
  };

  const deleteJob = async (jobId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await fetch(`${API_BASE}/test/${jobId}`, { method: "DELETE" });
      if (selectedJob?.job_id === jobId) {
        setSelectedJob(null);
        setDetails([]);
      }
      await fetchJobs();
    } catch (e) {
      console.error("deleteJob error:", e);
    }
  };

  const downloadReport = async (jobId: string) => {
    try {
      const res = await fetch(`${API_BASE}/test/${jobId}/report`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `report-${jobId}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      console.error("downloadReport error:", e);
      setError(`Failed to download report: ${e.message}`);
    }
  };

  const statusColor = (status: string) => {
    if (status === "completed") return "text-emerald-400";
    if (status === "failed") return "text-red-400";
    if (status === "running") return "text-yellow-400";
    return "text-slate-400";
  };

  const statusBg = (status: string) => {
    if (status === "completed")
      return "bg-emerald-500/10 border-emerald-500/30";
    if (status === "failed") return "bg-red-500/10 border-red-500/30";
    if (status === "running") return "bg-yellow-500/10 border-yellow-500/30";
    return "bg-slate-500/10 border-slate-500/30";
  };

  const methodColor = (method: string) => {
    const colors: Record<string, string> = {
      GET: "bg-emerald-500/20 text-emerald-400 border-emerald-500/30",
      POST: "bg-blue-500/20 text-blue-400 border-blue-500/30",
      PUT: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30",
      DELETE: "bg-red-500/20 text-red-400 border-red-500/30",
      PATCH: "bg-purple-500/20 text-purple-400 border-purple-500/30",
    };
    return (
      colors[method] || "bg-slate-500/20 text-slate-400 border-slate-500/30"
    );
  };

  const passRate = selectedJob
    ? parseFloat(selectedJob.pass_rate?.replace("%", "") || "0")
    : 0;

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-slate-100 font-mono">
      {/* Header */}
      <div className="border-b border-slate-800 px-6 py-4 flex items-center gap-3">
        <div className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />
        <h1 className="text-lg font-bold tracking-tight">API Auto-Tester</h1>
        <span className="text-xs text-slate-600 ml-2">{API_BASE}</span>
        <div className="ml-auto flex items-center gap-3">
          {error && (
            <span className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 px-2 py-1 rounded">
              {error}
            </span>
          )}
          <span className="text-slate-500 text-sm">{jobs.length} jobs</span>
        </div>
      </div>

      <div className="flex h-[calc(100vh-61px)]">
        {/* Sidebar */}
        <div className="w-80 border-r border-slate-800 flex flex-col">
          {/* Input */}
          <div className="p-4 border-b border-slate-800">
            <p className="text-xs text-slate-500 mb-2 uppercase tracking-widest">
              New Test
            </p>
            <input
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
              placeholder="https://api.example.com/openapi.json"
              value={specUrl}
              onChange={(e) => setSpecUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && createTest()}
            />
            <motion.button
              whileTap={{ scale: 0.97 }}
              onClick={createTest}
              disabled={loading || !specUrl.trim()}
              className="mt-2 w-full bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-500 text-white rounded-lg py-2 text-sm font-semibold transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <div className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Running...
                </>
              ) : (
                "▶ Run Tests"
              )}
            </motion.button>
          </div>

          {/* Job List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            <AnimatePresence>
              {jobs.length > 0 ? (
                jobs.map((job) => (
                  <motion.div
                    key={job.job_id}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    onClick={() => selectJob(job)}
                    className={`p-3 rounded-lg cursor-pointer border transition-all group ${
                      selectedJob?.job_id === job.job_id
                        ? "bg-slate-800 border-slate-600"
                        : "bg-transparent border-transparent hover:bg-slate-900 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-300 truncate max-w-[140px]">
                        #{job.job_id?.slice(0, 8)}
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs px-1.5 py-0.5 rounded border ${statusBg(job.status)} ${statusColor(job.status)}`}
                        >
                          {job.status === "running" && (
                            <span className="inline-block w-1.5 h-1.5 bg-yellow-400 rounded-full animate-pulse mr-1" />
                          )}
                          {job.status}
                        </span>
                        <button
                          onClick={(e) => deleteJob(job.job_id, e)}
                          className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-red-400 text-xs transition-all w-4 h-4 flex items-center justify-center"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 truncate mt-1">
                      {job.spec_url}
                    </p>
                    {job.status === "completed" && (
                      <div className="mt-2">
                        <div className="flex gap-3 mb-1">
                          <span className="text-xs text-emerald-400">
                            ✓ {job.passed ?? 0}
                          </span>
                          <span className="text-xs text-red-400">
                            ✗ {job.failed ?? 0}
                          </span>
                          <span className="text-xs text-slate-400">
                            {job.pass_rate ?? "0%"}
                          </span>
                        </div>
                        <div className="h-1 bg-slate-700 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-400 rounded-full transition-all"
                            style={{
                              width: job.pass_rate ?? "0%",
                            }}
                          />
                        </div>
                      </div>
                    )}
                    {job.status === "running" && (
                      <div className="mt-2 h-1 bg-slate-700 rounded-full overflow-hidden">
                        <div className="h-full w-1/3 bg-yellow-400 rounded-full animate-pulse" />
                      </div>
                    )}
                  </motion.div>
                ))
              ) : (
                <div className="text-center text-slate-600 text-sm mt-8 px-4">
                  <p className="text-2xl mb-2">🧪</p>
                  <p>No jobs yet</p>
                  <p className="text-xs mt-1">
                    Paste an OpenAPI URL above and run your first test
                  </p>
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Main Panel */}
        <div className="flex-1 overflow-hidden flex flex-col">
          {selectedJob ? (
            <>
              {/* Job Header */}
              <div className="border-b border-slate-800 px-6 py-4">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-3">
                      <h2 className="font-bold">
                        Job{" "}
                        <span className="text-slate-400">
                          #{selectedJob.job_id?.slice(0, 8)}
                        </span>
                      </h2>
                      <span
                        className={`text-xs px-2 py-0.5 rounded border ${statusBg(selectedJob.status)} ${statusColor(selectedJob.status)}`}
                      >
                        {selectedJob.status === "running" && (
                          <span className="inline-block w-1.5 h-1.5 bg-yellow-400 rounded-full animate-pulse mr-1" />
                        )}
                        {selectedJob.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1 max-w-lg truncate">
                      {selectedJob.spec_url}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {selectedJob.created_at
                        ? new Date(selectedJob.created_at).toLocaleString()
                        : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    {selectedJob.status === "completed" && (
                      <>
                        <div className="text-right">
                          <div className="flex gap-4 text-sm mb-1">
                            <span className="text-emerald-400 font-bold">
                              ✓ {selectedJob.passed ?? 0} passed
                            </span>
                            <span className="text-red-400 font-bold">
                              ✗ {selectedJob.failed ?? 0} failed
                            </span>
                            <span className="text-slate-300 font-bold">
                              {selectedJob.pass_rate ?? "0%"}
                            </span>
                          </div>
                          <div className="h-1.5 w-48 bg-slate-700 rounded-full overflow-hidden">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${passRate}%` }}
                              transition={{ duration: 0.8, ease: "easeOut" }}
                              className="h-full bg-emerald-400 rounded-full"
                            />
                          </div>
                        </div>
                        <button
                          onClick={() => downloadReport(selectedJob.job_id)}
                          className="bg-slate-800 hover:bg-slate-700 border border-slate-600 hover:border-emerald-500 rounded-lg px-3 py-1.5 text-xs transition-colors flex items-center gap-1.5"
                        >
                          ↓ CSV Report
                        </button>
                      </>
                    )}
                    {selectedJob.status === "running" && (
                      <div className="flex items-center gap-2 text-yellow-400 text-sm">
                        <div className="w-4 h-4 border-2 border-yellow-400/30 border-t-yellow-400 rounded-full animate-spin" />
                        Running tests...
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Tabs */}
              <div className="border-b border-slate-800 px-6 flex gap-4">
                {(["results", "details"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTab(t)}
                    className={`py-3 text-sm border-b-2 transition-colors capitalize ${
                      tab === t
                        ? "border-emerald-400 text-emerald-400"
                        : "border-transparent text-slate-500 hover:text-slate-300"
                    }`}
                  >
                    {t}
                    {t === "results" && details.length > 0 && (
                      <span className="ml-1.5 text-xs bg-slate-700 px-1.5 py-0.5 rounded-full">
                        {details.length}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Content */}
              <div className="flex-1 overflow-y-auto p-6">
                {tab === "results" && (
                  <div className="space-y-2">
                    {details.length > 0 ? (
                      details.map((r, i) => (
                        <motion.div
                          key={i}
                          initial={{ opacity: 0, y: 5 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: i * 0.02 }}
                          className={`flex items-center gap-4 p-3 rounded-lg border ${
                            r.passed
                              ? "bg-emerald-500/5 border-emerald-500/20"
                              : "bg-red-500/5 border-red-500/20"
                          }`}
                        >
                          <span
                            className={`text-sm font-bold ${r.passed ? "text-emerald-400" : "text-red-400"}`}
                          >
                            {r.passed ? "✓" : "✗"}
                          </span>
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded border ${methodColor(r.method)}`}
                          >
                            {r.method}
                          </span>
                          <span className="text-sm text-slate-300 flex-1 font-mono truncate">
                            {r.path}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-xs px-2 py-0.5 rounded font-bold ${
                                r.actual_status < 300
                                  ? "bg-emerald-500/20 text-emerald-400"
                                  : r.actual_status < 400
                                    ? "bg-yellow-500/20 text-yellow-400"
                                    : "bg-red-500/20 text-red-400"
                              }`}
                            >
                              {r.actual_status}
                            </span>
                            <span className="text-xs text-slate-600">
                              exp: {r.expected_status}
                            </span>
                          </div>
                          {!r.passed && r.failure_message && (
                            <span className="text-xs text-red-400 max-w-xs truncate shrink-0">
                              {r.failure_message}
                            </span>
                          )}
                        </motion.div>
                      ))
                    ) : selectedJob.status === "running" ? (
                      <div className="text-center text-slate-500 mt-16">
                        <div className="w-8 h-8 border-2 border-slate-600 border-t-emerald-400 rounded-full animate-spin mx-auto mb-3" />
                        <p>Tests running...</p>
                        <p className="text-xs mt-1 text-slate-600">
                          Results will appear here
                        </p>
                      </div>
                    ) : (
                      <div className="text-center text-slate-600 mt-16">
                        <p>No results found</p>
                        <p className="text-xs mt-1">
                          Check the console for API response details
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {tab === "details" && (
                  <div className="space-y-3">
                    {details.length > 0 ? (
                      details.map((r, i) => (
                        <div
                          key={i}
                          className="bg-slate-900 rounded-lg border border-slate-700 p-4"
                        >
                          <div className="flex items-center gap-3 mb-3">
                            <span
                              className={
                                r.passed ? "text-emerald-400" : "text-red-400"
                              }
                            >
                              {r.passed ? "✓" : "✗"}
                            </span>
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded border ${methodColor(r.method)}`}
                            >
                              {r.method}
                            </span>
                            <span className="text-sm text-slate-300">
                              {r.path}
                            </span>
                            <span
                              className={`ml-auto text-xs px-2 py-0.5 rounded font-bold ${
                                r.actual_status < 300
                                  ? "bg-emerald-500/20 text-emerald-400"
                                  : "bg-red-500/20 text-red-400"
                              }`}
                            >
                              {r.actual_status}
                            </span>
                          </div>
                          {r.body && (
                            <>
                              <p className="text-xs text-slate-500 mb-1">
                                Request Body:
                              </p>
                              <pre className="text-xs text-slate-300 bg-slate-800 rounded p-3 overflow-x-auto">
                                {JSON.stringify(r.body, null, 2)}
                              </pre>
                            </>
                          )}
                          {!r.passed && r.failure_message && (
                            <p className="text-xs text-red-400 mt-2 bg-red-500/10 rounded p-2">
                              {r.failure_message}
                            </p>
                          )}
                        </div>
                      ))
                    ) : (
                      <div className="text-center text-slate-600 mt-16">
                        <p>No details available</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-slate-600">
              <div className="text-center">
                <p className="text-5xl mb-4">⚡</p>
                <p className="text-lg font-semibold text-slate-400">
                  Select a job to view results
                </p>
                <p className="text-sm mt-1">
                  or run a new test from the sidebar
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
