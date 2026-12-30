{{/* Common labels for every object of the release. */}}
{{- define "catalog-cms.labels" -}}
app: {{ .Release.Name }}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end }}

{{/* Selector labels: must stay stable across upgrades. */}}
{{- define "catalog-cms.selectorLabels" -}}
app: {{ .Release.Name }}
{{- end }}
