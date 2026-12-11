package postgres

import (
	"io/fs"
	"net/url"
	"testing"
)

func TestConnStringEscapesAndSetsSearchPath(t *testing.T) {
	cfg := Config{Host: "db.example", Port: 5432, Database: "barriomarket", User: "svc_fleet",
		Password: "p@ss/w:rd", SSLMode: "require", MaxConns: 5}
	u, err := url.Parse(cfg.ConnString())
	if err != nil {
		t.Fatal(err)
	}
	if pw, _ := u.User.Password(); pw != "p@ss/w:rd" || u.User.Username() != "svc_fleet" {
		t.Fatalf("credentials %v", u.User)
	}
	q := u.Query()
	if u.Host != "db.example:5432" || u.Path != "/barriomarket" || q.Get("sslmode") != "require" || q.Get("search_path") != "fleet" {
		t.Fatalf("conn string %s", cfg.ConnString())
	}
}

func TestMigrationsAreEmbedded(t *testing.T) {
	files, err := fs.Glob(migrationsFS, "migrations/*.up.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no embedded migrations: %v %v", files, err)
	}
}
