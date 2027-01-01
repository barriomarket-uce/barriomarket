// Package postgres persists trips, offers and the transactional outbox in the fleet schema of the
// shared RDS PostgreSQL (role svc_fleet), with pgx v5. Migrations are embedded and applied at
// startup with golang-migrate.
package postgres

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"time"

	"github.com/golang-migrate/migrate/v4"
	migratepgx "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
)

// Schema is the service schema created by infra/sql/bm-schemas.sql.
const Schema = "fleet"

//go:embed migrations/*.sql
var migrationsFS embed.FS

// Config holds the connection settings (Secret db-fleet-dispatch-engine in EKS).
type Config struct {
	Host     string
	Port     int
	Database string
	User     string
	Password string
	SSLMode  string // disable (Compose) or require (RDS)
	MaxConns int32  // 13 services share one db.t4g.micro (ADR-013)
}

// ConnString builds the libpq URL; every connection uses search_path=fleet.
func (c Config) ConnString() string {
	u := url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(c.User, c.Password),
		Host:   net.JoinHostPort(c.Host, strconv.Itoa(c.Port)),
		Path:   "/" + c.Database,
	}
	q := url.Values{}
	q.Set("sslmode", c.SSLMode)
	q.Set("application_name", "fleet-dispatch-engine")
	q.Set("search_path", Schema)
	q.Set("connect_timeout", "5")
	u.RawQuery = q.Encode()
	return u.String()
}

// NewPool opens a pool of at most MaxConns connections and checks it.
func NewPool(ctx context.Context, cfg Config) (*pgxpool.Pool, error) {
	pc, err := pgxpool.ParseConfig(cfg.ConnString())
	if err != nil {
		return nil, fmt.Errorf("postgres config: %w", err)
	}
	pc.MaxConns = cfg.MaxConns
	pc.MinConns = 1
	pc.MaxConnIdleTime = 5 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, pc)
	if err != nil {
		return nil, fmt.Errorf("postgres pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("postgres ping: %w", err)
	}
	return pool, nil
}

// Migrate applies the embedded migrations as the service role. The schema already exists (owned by
// svc_fleet), so the migration table lives in it too.
func Migrate(cfg Config) (uint, error) {
	connCfg, err := pgx.ParseConfig(cfg.ConnString())
	if err != nil {
		return 0, fmt.Errorf("postgres config: %w", err)
	}
	db := stdlib.OpenDB(*connCfg)
	defer db.Close()

	driver, err := migratepgx.WithInstance(db, &migratepgx.Config{
		SchemaName:      Schema,
		MigrationsTable: "schema_migrations",
	})
	if err != nil {
		return 0, fmt.Errorf("migrate driver: %w", err)
	}
	src, err := iofs.New(migrationsFS, "migrations")
	if err != nil {
		return 0, fmt.Errorf("migrate source: %w", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "pgx5", driver)
	if err != nil {
		return 0, fmt.Errorf("migrate: %w", err)
	}
	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return 0, fmt.Errorf("migrate up: %w", err)
	}
	version, dirty, err := m.Version()
	if err != nil {
		return 0, fmt.Errorf("migrate version: %w", err)
	}
	if dirty {
		return version, fmt.Errorf("migration %d is dirty", version)
	}
	return version, nil
}
