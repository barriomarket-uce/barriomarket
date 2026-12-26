package main

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
)

// config is read from the environment (Helm values and Secrets in EKS, Compose locally).
type config struct {
	HTTPAddr string
	GRPCAddr string
	LogLevel slog.Level

	DBHost     string
	DBPort     int
	DBName     string
	DBUser     string
	DBPassword string
	DBSSLMode  string
	DBMaxConns int

	KafkaBrokers      []string
	SchemaRegistryURL string
	RedisAddr         string

	MQTTURL      string
	MQTTUsername string
	MQTTPassword string
	MQTTWorkers  int

	DispatchWorkers  int
	DispatchTimeout  time.Duration
	DispatchRadiusKm float64
	OfferTTL         time.Duration
	StaleSearching   time.Duration
	ReaperInterval   time.Duration
	ReaperBatch      int
	ShutdownTimeout  time.Duration
}

type envReader struct {
	missing []string
	errs    []error
}

func (r *envReader) required(key string) string {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		r.missing = append(r.missing, key)
	}
	return v
}

func (r *envReader) str(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func (r *envReader) integer(key string, def int) int {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		r.errs = append(r.errs, fmt.Errorf("%s must be a positive integer, got %q", key, v))
	}
	return n
}

func (r *envReader) float(key string, def float64) float64 {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil || f <= 0 {
		r.errs = append(r.errs, fmt.Errorf("%s must be a positive number, got %q", key, v))
	}
	return f
}

func (r *envReader) duration(key string, def time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		r.errs = append(r.errs, fmt.Errorf("%s must be a positive duration (e.g. 400ms), got %q", key, v))
	}
	return d
}

// loadConfig reads the environment. Connection settings and credentials have no defaults, so a
// missing Secret stops the service at startup.
func loadConfig() (config, error) {
	r := &envReader{}
	c := config{
		HTTPAddr: r.str("HTTP_ADDR", ":8080"),
		GRPCAddr: r.str("GRPC_ADDR", ":9090"),

		DBHost:     r.required("DB_HOST"),
		DBPort:     r.integer("DB_PORT", 5432),
		DBName:     r.required("DB_NAME"),
		DBUser:     r.required("DB_USER"),
		DBPassword: r.required("DB_PASSWORD"),
		DBSSLMode:  r.str("DB_SSLMODE", "require"),
		DBMaxConns: r.integer("DB_MAX_CONNS", 5),

		KafkaBrokers:      strings.Split(r.required("KAFKA_BOOTSTRAP_SERVERS"), ","),
		SchemaRegistryURL: r.required("SCHEMA_REGISTRY_URL"),
		RedisAddr:         r.required("REDIS_ADDR"),

		MQTTURL:      r.required("MQTT_URL"),
		MQTTUsername: r.required("MQTT_USERNAME"),
		MQTTPassword: r.required("MQTT_PASSWORD"),
		MQTTWorkers:  r.integer("MQTT_WORKERS", 16),

		DispatchWorkers:  r.integer("DISPATCH_WORKERS", 8),
		DispatchTimeout:  r.duration("DISPATCH_TIMEOUT", 400*time.Millisecond),
		DispatchRadiusKm: r.float("DISPATCH_RADIUS_KM", 3),
		OfferTTL:         r.duration("OFFER_TTL", 20*time.Second),
		StaleSearching:   r.duration("STALE_SEARCHING", 5*time.Second),
		ReaperInterval:   r.duration("REAPER_INTERVAL", time.Second),
		ReaperBatch:      r.integer("REAPER_BATCH", 20),
		ShutdownTimeout:  r.duration("SHUTDOWN_TIMEOUT", 20*time.Second),
	}
	if err := c.LogLevel.UnmarshalText([]byte(r.str("LOG_LEVEL", "INFO"))); err != nil {
		r.errs = append(r.errs, fmt.Errorf("LOG_LEVEL: %w", err))
	}
	if len(r.missing) > 0 {
		r.errs = append(r.errs, fmt.Errorf("missing environment variables: %s", strings.Join(r.missing, ", ")))
	}
	return c, errors.Join(r.errs...)
}
