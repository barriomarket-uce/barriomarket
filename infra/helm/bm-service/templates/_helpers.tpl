{{/* Common labels. "app" is the selector used by Services, PDBs and dashboards. */}}
{{- define "bm-service.labels" -}}
app: {{ .Release.Name }}
app.kubernetes.io/name: {{ .Release.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: barriomarket
app.kubernetes.io/version: {{ .Values.image.tag | default "unset" | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end }}

{{/* Selector labels: must stay stable across upgrades. */}}
{{- define "bm-service.selectorLabels" -}}
app: {{ .Release.Name }}
{{- end }}

{{/* Renders one probe from probes.<name>; the caller checks .enabled. */}}
{{- define "bm-service.probe" -}}
{{- if eq .probe.type "tcp" -}}
tcpSocket:
  port: http
{{- else -}}
httpGet:
  path: {{ .probe.path }}
  port: http
{{- end }}
initialDelaySeconds: {{ .probe.initialDelaySeconds }}
periodSeconds: {{ .probe.periodSeconds }}
timeoutSeconds: {{ .probe.timeoutSeconds }}
failureThreshold: {{ .probe.failureThreshold }}
{{- end }}
