package main

import (
	"strings"
	"testing"
	"time"
)

func setRequired(t *testing.T) {
	t.Helper()
	for k, v := range map[string]string{
		"DB_HOST": "localhost", "DB_NAME": "barriomarket", "DB_USER": "svc_fleet", "DB_PASSWORD": "x",
		"KAFKA_BOOTSTRAP_SERVERS": "k1:9092,k2:9092", "SCHEMA_REGISTRY_URL": "http://r/apis/ccompat/v7",
		"REDIS_ADDR": "redis:6379", "MQTT_URL": "mqtt://mosquitto:1883", "MQTT_USERNAME": "u", "MQTT_PASSWORD": "p",
	} {
		t.Setenv(k, v)
	}
}

func TestLoadConfigDefaults(t *testing.T) {
	setRequired(t)
	cfg, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DispatchTimeout != 400*time.Millisecond || cfg.OfferTTL != 20*time.Second || cfg.DBMaxConns != 5 ||
		cfg.DBSSLMode != "require" || cfg.DispatchRadiusKm != 3 || len(cfg.KafkaBrokers) != 2 || cfg.HTTPAddr != ":8080" ||
		cfg.GRPCAddr != ":9090" {
		t.Fatalf("unexpected defaults %+v", cfg)
	}
}

func TestLoadConfigFailsWithoutSecrets(t *testing.T) {
	setRequired(t)
	t.Setenv("DB_PASSWORD", "")
	t.Setenv("MQTT_PASSWORD", "")
	_, err := loadConfig()
	if err == nil || !strings.Contains(err.Error(), "DB_PASSWORD") || !strings.Contains(err.Error(), "MQTT_PASSWORD") {
		t.Fatalf("got %v", err)
	}
}

func TestLoadConfigRejectsBadValues(t *testing.T) {
	setRequired(t)
	t.Setenv("DISPATCH_TIMEOUT", "fast")
	t.Setenv("DISPATCH_WORKERS", "0")
	t.Setenv("LOG_LEVEL", "LOUD")
	_, err := loadConfig()
	if err == nil || !strings.Contains(err.Error(), "DISPATCH_TIMEOUT") || !strings.Contains(err.Error(), "DISPATCH_WORKERS") ||
		!strings.Contains(err.Error(), "LOG_LEVEL") {
		t.Fatalf("got %v", err)
	}
}
