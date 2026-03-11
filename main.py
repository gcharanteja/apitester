import csv
import io
import json
import uuid
import urllib.request
import logging
from datetime import datetime
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import create_engine, Column, String, Integer, Boolean, Text, DateTime, JSON
from sqlalchemy.orm import declarative_base, sessionmaker

logging.basicConfig(level=logging.DEBUG, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

app = FastAPI(title="API Auto-Tester")
#opo
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Fetch secrets from Key Vault at startup
KEY_VAULT_BASE = "https://keyvaultt.onrender.com"

def fetch_secret(key: str) -> str:
    """Fetch a secret from the Key Vault API."""
    url = f"{KEY_VAULT_BASE}/secrets/{key}"
    try:
        with urllib.request.urlopen(url, timeout=10) as resp:
            data = json.loads(resp.read())
            return data.get("value", "").strip()
    except Exception as e:
        logger.error(f"Failed to fetch secret '{key}': {e}")
        raise

# Load secrets at startup
DATABASE_URL = fetch_secret("DATABASE_URL")
API_KEY = fetch_secret("openrouter")

logger.info("Secrets loaded from Key Vault")

# Database setup
engine = create_engine(DATABASE_URL)
SessionLocal = sessionmaker(bind=engine)
Base = declarative_base()


class Job(Base):
    __tablename__ = "jobs"
    
    id = Column(String, primary_key=True, index=True)
    status = Column(String, default="pending")
    spec_url = Column(Text)
    test_plan = Column(JSON)
    results = Column(JSON)
    csv_report = Column(Text)
    test_count = Column(Integer, default=0)
    passed = Column(Integer, default=0)
    failed = Column(Integer, default=0)
    pass_rate = Column(String, default="0%")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class TestResult(Base):
    __tablename__ = "test_results"
    
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    job_id = Column(String, index=True)
    method = Column(String)
    path = Column(Text)
    body = Column(JSON, nullable=True)
    expected_status = Column(Integer)
    actual_status = Column(Integer)
    passed = Column(Boolean)
    failure_message = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


# Create tables
Base.metadata.create_all(bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def call_ai(prompt: str) -> str:
    """Call OpenRouter AI API with Step function."""
    req = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=json.dumps({
            "model": "stepfun/step-3.5-flash:free",
            "messages": [{"role": "user", "content": prompt}]
        }).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {API_KEY}"}
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read())["choices"][0]["message"]["content"]


def generate_test_plan(openapi_spec: dict) -> list:
    """Generate test plan from OpenAPI spec using AI."""
    prompt = f"""Given this OpenAPI spec, generate a JSON array of test cases.
Each test should have: method, path, body (or null), expected_status.
Include tests for all endpoints with realistic data.

OpenAPI spec:
{json.dumps(openapi_spec, indent=2)[:5000]}

Respond ONLY with a valid JSON array like:
[{{"method": "GET", "path": "/health", "body": null, "expected_status": 200}}]
"""
    response = call_ai(prompt)
    start = response.find("[")
    end = response.rfind("]") + 1
    return json.loads(response[start:end]) if start != -1 else []


def substitute_path_params(path: str, params: dict) -> str:
    """Substitute path parameters like {id} with actual values."""
    for key, value in params.items():
        path = path.replace(f"{{{key}}}", str(value))
    return path


def execute_tests(test_plan: list, base_url: str) -> list:
    """Execute tests and return results."""
    results = []
    path_params = {"id": 1, "user_id": 1, "item_id": 1}
    
    for test in test_plan:
        method = test["method"].upper()
        path = substitute_path_params(test["path"], path_params)
        url = f"{base_url.rstrip('/')}{path}"
        body = test.get("body")
        expected = test.get("expected_status", 200)
        
        try:
            req = urllib.request.Request(url, method=method)
            req.add_header("Content-Type", "application/json")
            
            if body and method in ("POST", "PUT", "PATCH"):
                req.data = json.dumps(body).encode()
            
            with urllib.request.urlopen(req, timeout=30) as resp:
                actual_status = resp.status
        except urllib.error.HTTPError as e:
            actual_status = e.code
        except Exception as e:
            actual_status = 0
        
        passed = actual_status == expected
        results.append({
            "method": method,
            "path": path,
            "body": body,
            "expected_status": expected,
            "actual_status": actual_status,
            "passed": passed,
            "failure_message": "" if passed else f"Expected {expected}, got {actual_status}"
        })
    
    return results


def generate_csv_report(job_id: str, results: list) -> str:
    """Generate CSV report from test results."""
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Test ID", "Method", "Path", "Expected", "Actual", "Passed", "Failure Message"])
    
    for i, r in enumerate(results, 1):
        writer.writerow([
            f"{job_id}-{i}", r["method"], r["path"],
            r["expected_status"], r["actual_status"],
            "PASS" if r["passed"] else "FAIL", r["failure_message"]
        ])
    
    total = len(results)
    passed = sum(1 for r in results if r["passed"])
    failed = total - passed
    rate = f"{(passed/total*100):.1f}%" if total else "0%"
    writer.writerow([])
    writer.writerow(["Summary", total, passed, failed, rate])
    
    return output.getvalue()


@app.get("/")
def root():
    return {"message": "API Auto-Tester", "endpoints": ["/test", "/test/{job_id}", "/docs"]}


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.post("/test")
def create_test(spec_url: str):
    """Create a new API test job from OpenAPI spec URL."""
    db = SessionLocal()
    job_id = str(uuid.uuid4())[:8]
    
    logger.info("=" * 60)
    logger.info(f"JOB {job_id} STARTED")
    logger.info("=" * 60)
    logger.info(f"Step 1: Fetching OpenAPI spec from: {spec_url}")
    
    try:
        # Create job record
        job = Job(
            id=job_id,
            status="running",
            spec_url=spec_url
        )
        db.add(job)
        db.commit()
        
        # Fetch OpenAPI spec
        with urllib.request.urlopen(spec_url, timeout=30) as resp:
            openapi_spec = json.loads(resp.read())
        
        logger.info(f"Step 1 COMPLETE: Fetched OpenAPI spec")
        logger.info(f"  - API Title: {openapi_spec.get('info', {}).get('title', 'Unknown')}")
        logger.info(f"  - Paths count: {len(openapi_spec.get('paths', {}))}")
        
        logger.info(f"\nStep 2: Sending OpenAPI spec to AI (Step function)...")
        logger.info(f"  - Model: stepfun/step-3.5-flash:free")
        
        # Generate test plan using AI
        test_plan = generate_test_plan(openapi_spec)
        
        logger.info(f"Step 2 COMPLETE: AI generated test plan")
        logger.info(f"  - Test count: {len(test_plan)}")
        logger.info(f"  - Test plan: {json.dumps(test_plan, indent=2)}")
        
        # Execute tests
        base_url = spec_url.replace("/openapi.json", "")
        logger.info(f"\nStep 3: Executing tests against base URL: {base_url}")
        
        results = execute_tests(test_plan, base_url)
        
        logger.info(f"Step 3 COMPLETE: Tests executed")
        passed = sum(1 for r in results if r["passed"])
        failed = len(results) - passed
        logger.info(f"  - Total: {len(results)}, Passed: {passed}, Failed: {failed}")
        
        # Generate CSV report
        csv_content = generate_csv_report(job_id, results)
        logger.info(f"\nStep 4: CSV report generated")
        
        # Save to database
        job.status = "completed"
        job.test_plan = test_plan
        job.results = results
        job.csv_report = csv_content
        job.test_count = len(results)
        job.passed = passed
        job.failed = failed
        job.pass_rate = f"{(passed/len(results)*100):.1f}%" if results else "0%"
        
        # Save individual test results
        for r in results:
            test_result = TestResult(
                job_id=job_id,
                method=r["method"],
                path=r["path"],
                body=r.get("body"),
                expected_status=r["expected_status"],
                actual_status=r["actual_status"],
                passed=r["passed"],
                failure_message=r["failure_message"]
            )
            db.add(test_result)
        
        db.commit()
        
        logger.info(f"\nJOB {job_id} SAVED TO DATABASE")
        logger.info(f"=" * 60)
        
        return {
            "job_id": job_id,
            "status": job.status,
            "test_count": job.test_count,
            "passed": job.passed,
            "failed": job.failed,
            "pass_rate": job.pass_rate
        }
    
    except Exception as e:
        logger.error(f"JOB {job_id} FAILED: {str(e)}")
        logger.exception("Full traceback:")
        
        # Update job status in database
        job.status = "failed"
        job.results = {"error": str(e)}
        db.commit()
        
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()


@app.get("/test/{job_id}")
def get_test(job_id: str):
    """Get test job status and results."""
    db = SessionLocal()
    try:
        job = db.query(Job).filter(Job.id == job_id).first()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        
        return {
            "job_id": job_id,
            "status": job.status,
            "spec_url": job.spec_url,
            "test_count": job.test_count,
            "passed": job.passed,
            "failed": job.failed,
            "pass_rate": job.pass_rate,
            "created_at": job.created_at.isoformat() if job.created_at else None
        }
    finally:
        db.close()


@app.get("/test/{job_id}/details")
def get_test_details(job_id: str):
    """Get full test job details including test plan and results."""
    db = SessionLocal()
    try:
        job = db.query(Job).filter(Job.id == job_id).first()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        
        test_results = db.query(TestResult).filter(TestResult.job_id == job_id).all()
        
        return {
            "job_id": job_id,
            "status": job.status,
            "spec_url": job.spec_url,
            "test_plan": job.test_plan,
            "results": [
                {
                    "method": r.method,
                    "path": r.path,
                    "body": r.body,
                    "expected_status": r.expected_status,
                    "actual_status": r.actual_status,
                    "passed": r.passed,
                    "failure_message": r.failure_message
                }
                for r in test_results
            ],
            "test_count": job.test_count,
            "passed": job.passed,
            "failed": job.failed,
            "pass_rate": job.pass_rate,
            "created_at": job.created_at.isoformat() if job.created_at else None
        }
    finally:
        db.close()


@app.get("/test/{job_id}/report")
def get_test_report(job_id: str):
    """Download CSV report for test job."""
    db = SessionLocal()
    try:
        job = db.query(Job).filter(Job.id == job_id).first()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        
        if not job.csv_report:
            raise HTTPException(status_code=404, detail="Report not found")
        
        return Response(
            content=job.csv_report,
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename=test_report_{job_id}.csv"}
        )
    finally:
        db.close()


@app.delete("/test/{job_id}")
def delete_test(job_id: str):
    """Delete a test job."""
    db = SessionLocal()
    try:
        job = db.query(Job).filter(Job.id == job_id).first()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        
        # Delete associated test results
        db.query(TestResult).filter(TestResult.job_id == job_id).delete()
        
        # Delete job
        db.delete(job)
        db.commit()
        
        return {"message": f"Job {job_id} deleted"}
    finally:
        db.close()


@app.get("/jobs")
def list_jobs():
    """List all test jobs."""
    db = SessionLocal()
    try:
        jobs = db.query(Job).order_by(Job.created_at.desc()).all()
        return {
            "jobs": [
                {
                    "job_id": job.id,
                    "status": job.status,
                    "test_count": job.test_count,
                    "passed": job.passed,
                    "failed": job.failed,
                    "pass_rate": job.pass_rate,
                    "created_at": job.created_at.isoformat() if job.created_at else None
                }
                for job in jobs
            ]
        }
    finally:
        db.close()
