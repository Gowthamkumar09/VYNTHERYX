import argparse, json, sys

def _simple_overlap(a,b):
    set_a=set(a.lower().split())
    set_b=set(b.lower().split())
    if not set_a or not set_b:
        return 0.0
    return len(set_a & set_b)/len(set_a | set_b)

def score(question:str,evidence:str)->float:
    """Return a dummy bidirectional score based on token overlap.
    Real implementation should use trained cross‑encoders.
    """
    return _simple_overlap(question,evidence)

# Optional FastAPI wrapper – only imported if FastAPI is available
try:
    from fastapi import FastAPI, Request
    from fastapi.responses import JSONResponse
    app=FastAPI()
    @app.post("/score")
    async def score_endpoint(req:Request):
        data=await req.json()
        q=data.get("question","")
        e=data.get("evidence","")
        return JSONResponse({"score":score(q,e)})
except ImportError:
    app=None

if __name__=="__main__":
    parser=argparse.ArgumentParser(description="Compute bidirectional faithfulness score.")
    parser.add_argument("question",help="Question string")
    parser.add_argument("evidence",help="Evidence string")
    args=parser.parse_args()
    print(json.dumps({"score":score(args.question,args.evidence)}))
