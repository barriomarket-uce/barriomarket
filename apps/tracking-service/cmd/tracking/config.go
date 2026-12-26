package main

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/barriomarket/tracking-service/internal/adapters/dynamo"
	"github.com/barriomarket/tracking-service/internal/adapters/redisstore"
	"github.com/barriomarket/tracking-service/internal/adapters/ws"
)

// config is read from the environment (Helm values and Secrets in EKS, Compose locally).
type config struct {
	HTTPAddr string
	LogLevel slog.Level

	KafkaBrokers      []string
	SchemaRegistryURL string
	RedisAddr         string
	OrderQueryURL     string
	OrderQueryTimeout time.Duration

	MQTTURL      string
	MQTTUsername string
	MQTTPassword string
	MQTTWorkers  int

	History dynamo.Config

	MaxConnections  int
	ShutdownTimeout time.Duration

	// Not read from the environment; the tests shorten them.
	WebSocket ws.Config
	Feed      redisstore.FeedConfig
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

func (r *envReader) duration(key string, def time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		r.errs = append(r.errs, fmt.Errorf("%s must be a positive duration (e.g. 1s), got %q", key, v))
	}
	return d
}

// loadConfig reads the environment. Connection settings and credentials have no defaults, so a
// missing Secret stops the service at startup.
func loadConfig() (config, error) {
	r := &envReader{}
	c := config{
		HTTPAddr: r.str("HTTP_ADDR", ":8080"),

		KafkaBrokers:      strings.Split(r.required("KAFKA_BOOTSTRAP_SERVERS"), ","),
		SchemaRegistryURL: r.required("SCHEMA_REGISTRY_URL"),
		RedisAddr:         r.required("REDIS_ADDR"),
		OrderQueryURL:     r.required("ORDER_QUERY_URL"),
		OrderQueryTimeout: r.duration("ORDER_QUERY_TIMEOUT", time.Second),

		MQTTURL:      r.required("MQTT_URL"),
		MQTTUsername: r.required("MQTT_USERNAME"),
		MQTTPassword: r.required("MQTT_PASSWORD"),
		MQTTWorkers:  r.integer("MQTT_WORKERS", 8),

		// The endpoint is only for DynamoDB Local.
		History: dynamo.Config{Table: r.required("TRACKING_TABLE"), Region: r.required("AWS_REGION"),
			Endpoint: r.str("DYNAMODB_ENDPOINT", "")},

		MaxConnections:  r.integer("WS_MAX_CONNECTIONS", 1000),
		ShutdownTimeout: r.duration("SHUTDOWN_TIMEOUT", 20*time.Second),

		WebSocket: ws.DefaultConfig(),
		Feed:      redisstore.DefaultFeedConfig(),
	}
	if err := c.LogLevel.UnmarshalText([]byte(r.str("LOG_LEVEL", "INFO"))); err != nil {
		r.errs = append(r.errs, fmt.Errorf("LOG_LEVEL: %w", err))
	}
	if len(r.missing) > 0 {
		r.errs = append(r.errs, fmt.Errorf("missing environment variables: %s", strings.Join(r.missing, ", ")))
	}
	return c, errors.Join(r.errs...)
}
