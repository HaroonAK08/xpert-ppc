#!/usr/bin/env bash
# What the engine did. Run after submitting a form.
set -uo pipefail
TOKEN=$(cat /tmp/engine-token.txt 2>/dev/null)

echo "=============== LEADS ==============="
docker exec khan-mongo mongosh xpertppc_leads --quiet --eval '
db.leads.find({}, {name:1,email:1,status:1,qualification:1,source:1,sourceDetail:1,"consent.marketing":1,"consent.basis":1,emailStatus:1,_id:0})
  .sort({createdAt:-1}).limit(10).forEach(l => printjson(l));' 2>/dev/null

echo
echo "=============== TIMELINE (newest first) ==============="
docker exec khan-mongo mongosh xpertppc_leads --quiet --eval '
db.leadactivities.find({}, {action:1,actorType:1,metadata:1,_id:0})
  .sort({createdAt:-1}).limit(15).forEach(a =>
    print("  " + a.action.padEnd(24) + " by " + (a.actorType||"?") +
          (a.metadata && a.metadata.reason ? "  reason=" + a.metadata.reason : "")));' 2>/dev/null

echo
echo "=============== AUTOMATION ==============="
docker exec khan-mongo mongosh xpertppc_leads --quiet --eval '
db.automationruns.find({}, {outcome:1,actionsRun:1,_id:0}).sort({createdAt:-1}).limit(5)
  .forEach(r => print("  outcome=" + r.outcome + "  actions=" +
    (r.actionsRun||[]).map(a => a.type + (a.ok ? ":ok" : ":FAILED")).join(", ")));' 2>/dev/null

echo
echo "=============== EMAIL ==============="
docker exec khan-mongo mongosh xpertppc_leads --quiet --eval '
print("  enrollments: " + db.sequence_enrollments.countDocuments({}));
db.sequence_sends.find({}, {stepIndex:1,status:1,denyReason:1,_id:0}).sort({createdAt:-1}).limit(10)
  .forEach(s => print("  step " + s.stepIndex + "  " + s.status +
    (s.denyReason ? "  denied: " + s.denyReason : "")));
print("  suppressions: " + db.suppressions.countDocuments({}));' 2>/dev/null

echo
echo "=============== OUTBOX ==============="
docker exec khan-mongo mongosh xpertppc_leads --quiet --eval '
db.eventoutboxes.aggregate([{$group:{_id:{name:"$name",status:"$status"},n:{$sum:1}}}])
  .forEach(r => print("  " + r._id.name + "  " + r._id.status + "  x" + r.n));' 2>/dev/null

if [ -n "$TOKEN" ]; then
  echo
  echo "=============== REPORT (via the API) ==============="
  curl -s -H "Authorization: Bearer $TOKEN" http://localhost:4100/api/v1/reports/overview \
    | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print('  leads total:',d['leads']['total']);print('  by status:  ',{k:v for k,v in d['leads']['byStatus'].items() if v});print('  conversion: ',d['conversion']['conversionRate'])" 2>/dev/null
fi

echo
echo "=============== EMAIL THAT WOULD HAVE BEEN SENT ==============="
echo "  (MAIL_DRIVER=noop — nothing leaves the machine; look for 'noop mail' lines)"
grep -o '"subject":"[^"]*"' /tmp/claude-1000/*/748dd230-3258-4e68-9b37-493fae50d79a/tasks/b88ipver5.output 2>/dev/null | tail -5 || true
