package main

import (
	"os"
	"regexp"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

const repoRoot = "../../../../"

// historyTable is the definition of bm-tracking-history: the names and types of its keys and its TTL.
type historyTable struct{ name, hash, hashType, sort, sortType, ttl string }

func readRepo(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(repoRoot + path)
	if err != nil {
		t.Fatal(err)
	}
	return strings.ReplaceAll(string(raw), "\r\n", "\n")
}

func submatch(t *testing.T, text, pattern string) string {
	t.Helper()
	m := regexp.MustCompile(pattern).FindStringSubmatch(text)
	if m == nil {
		t.Fatalf("nothing matches %s", pattern)
	}
	return m[1]
}

// terraformTable reads the table that AWS has. The integration tests create theirs from it too.
func terraformTable(t *testing.T) historyTable {
	t.Helper()
	block := submatch(t, readRepo(t, "infra/terraform/envs/academy-persistent/main.tf"),
		`(?s)resource "aws_dynamodb_table" "tracking_history" \{\n(.*?)\n\}`)
	typeOf := func(name string) string {
		return submatch(t, block, `attribute \{\s+name\s+= "`+name+`"\s+type\s+= "(\w)"`)
	}
	table := historyTable{
		name: submatch(t, block, `(?m)^  name\s+= "([^"]+)"`),
		hash: submatch(t, block, `hash_key\s+= "(\w+)"`),
		sort: submatch(t, block, `range_key\s+= "(\w+)"`),
		ttl:  submatch(t, block, `ttl \{\s+attribute_name = "(\w+)"\s+enabled\s+= true`),
	}
	table.hashType, table.sortType = typeOf(table.hash), typeOf(table.sort)
	return table
}

func TestComposeTableMatchesTerraform(t *testing.T) {
	want := terraformTable(t)
	if want != (historyTable{"bm-tracking-history", "tripId", "S", "ts", "N", "expiresAt"}) {
		t.Errorf("the adapter does not write to a table like %+v", want)
	}
	var compose struct {
		Services map[string]struct {
			Command     any
			Environment map[string]string
		}
	}
	if err := yaml.Unmarshal([]byte(readRepo(t, "deploy/compose/docker-compose.yml")), &compose); err != nil {
		t.Fatal(err)
	}
	command, ok := compose.Services["dynamodb-init"].Command.([]any)
	if !ok || len(command) != 1 {
		t.Fatalf("command of dynamodb-init: %v", compose.Services["dynamodb-init"].Command)
	}
	script := command[0].(string)
	create := submatch(t, script, `(?s)create-table (.*?)\n\s*aws `)
	typeOf := func(name string) string {
		return submatch(t, create, `AttributeName=`+name+`,AttributeType=(\w)`)
	}
	got := historyTable{
		name: submatch(t, create, `--table-name (\S+)`),
		hash: submatch(t, create, `AttributeName=(\w+),KeyType=HASH`),
		sort: submatch(t, create, `AttributeName=(\w+),KeyType=RANGE`),
		ttl:  submatch(t, script, `update-time-to-live[^&;]*Enabled=true,AttributeName=(\w+)`),
	}
	got.hashType, got.sortType = typeOf(got.hash), typeOf(got.sort)
	if got != want {
		t.Errorf("Compose creates %+v, Terraform %+v", got, want)
	}
	if table := compose.Services["tracking-service"].Environment["TRACKING_TABLE"]; table != want.name {
		t.Errorf("tracking-service uses the table %q in Compose", table)
	}
	if args := compose.Services["dynamodb"].Command; !strings.Contains(strings.Join(anyStrings(args), " "), "-sharedDb") {
		t.Error("without -sharedDb the job and the service could see different tables")
	}
}

func anyStrings(v any) []string {
	var out []string
	list, _ := v.([]any)
	for _, s := range list {
		out = append(out, s.(string))
	}
	return out
}
