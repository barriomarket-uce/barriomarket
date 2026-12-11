// Summarises the OWASP ZAP API scan reports of scripts/academy/zap-scan.sh (REQ-05) and decides
// the result: it exits 1 when any High alert (riskcode 3) has no justified IGNORE rule in
// infra/zap/rules.tsv, or when the rules file is invalid (an IGNORE without justification).
// Usage: node scripts/academy/zap-report.mjs <rules.tsv> <report.json>...
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const RISK = { 3: 'High', 2: 'Medium', 1: 'Low', 0: 'Informational' };
const LEVELS = new Set(['IGNORE', 'INFO', 'WARN', 'FAIL', 'OUTOFSCOPE']);

/** Parses the ZAP config file and returns the IGNORE justifications by plugin id. */
function readRules(text) {
  const ignored = new Map();
  const errors = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.startsWith('#') || line.trim() === '') return;
    const [id, level, name, justification] = line.split('\t');
    const where = `line ${index + 1}`;
    if (!/^[0-9]+(,[0-9]+)*$|^\*$/.test(id ?? '')) errors.push(`${where}: invalid plugin id '${id}'`);
    if (!LEVELS.has(level)) errors.push(`${where}: invalid level '${level}'`);
    if (name === undefined) errors.push(`${where}: missing rule name (third column)`);
    if (level === 'IGNORE') {
      if (!justification || justification.trim() === '') errors.push(`${where}: IGNORE of ${id} without justification`);
      else ignored.set(id, justification.trim());
    }
  });
  return { ignored, errors };
}

/** Alerts of a ZAP JSON report (traditional-json), one entry per alert type and site. */
function readAlerts(report) {
  return (report.site ?? []).flatMap((site) =>
    (site.alerts ?? []).map((alert) => ({
      site: site['@name'],
      pluginId: String(alert.pluginid),
      name: alert.alert ?? alert.name,
      risk: Number(alert.riskcode),
      count: Number(alert.count ?? (alert.instances ?? []).length),
      uri: alert.instances?.[0]?.uri,
    })),
  );
}

function main(args) {
  const [rulesPath, ...reports] = args;
  if (!rulesPath || reports.length === 0) {
    console.error('Usage: node scripts/academy/zap-report.mjs <rules.tsv> <report.json>...');
    return 2;
  }
  const { ignored, errors } = readRules(readFileSync(rulesPath, 'utf8'));
  if (errors.length > 0) {
    console.error(`Invalid ${rulesPath}:\n  ${errors.join('\n  ')}`);
    return 1;
  }
  let unjustified = 0;
  for (const path of reports) {
    const alerts = readAlerts(JSON.parse(readFileSync(path, 'utf8')));
    const byRisk = [3, 2, 1, 0].map((risk) => `${RISK[risk]} ${alerts.filter((a) => a.risk === risk).length}`).join(', ');
    console.log(`${basename(path)}: ${byRisk}`);
    for (const alert of alerts.sort((a, b) => b.risk - a.risk)) {
      const justification = ignored.get(alert.pluginId);
      let mark = '';
      if (alert.risk === 3) {
        if (justification) mark = ` [IGNORE: ${justification}]`;
        else {
          mark = ' [FAIL]';
          unjustified += 1;
        }
      }
      console.log(`  ${RISK[alert.risk]} ${alert.pluginId} ${alert.name} (${alert.count})${mark}${alert.uri ? ` e.g. ${alert.uri}` : ''}`);
    }
  }
  if (unjustified > 0) {
    console.error(`${unjustified} High alert(s) without a justified IGNORE in ${rulesPath}.`);
    return 1;
  }
  console.log('No High alerts without justification.');
  return 0;
}

process.exit(main(process.argv.slice(2)));
