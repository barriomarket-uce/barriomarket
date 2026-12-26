package main

import (
	"strings"
	"testing"
	"time"

	"github.com/barriomarket/tracking-service/internal/adapters/dynamo"
)

func setRequired(t *testing.T) {
	for k, v := range map[string]string{
		"KAFKA_BOOTSTRAP_SERVERS": "k1:9092,k2:9092", "SCHEMA_REGISTRY_URL": "http://r", "REDIS_ADDR": "redis:6379",
		"ORDER_QUERY_URL": "http://order-query", "MQTT_URL": "mqtt://m:1883", "MQTT_USERNAME": "u", "MQTT_PASSWORD": "p",
		"TRACKING_TABLE": "routes", "AWS_REGION": "us-east-1", "DYNAMODB_ENDPOINT": "",
	} {
		t.Setenv(k, v)
	}
}

func TestLoadConfig(t *testing.T) {
	setRequired(t)
	c, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if len(c.KafkaBrokers) != 2 || c.HTTPAddr != ":8080" || c.OrderQueryTimeout != time.Second || c.MaxConnections != 1000 ||
		c.WebSocket.PingInterval != 20*time.Second || c.WebSocket.MaxDuration != time.Hour || c.ShutdownTimeout != 20*time.Second ||
		c.History != (dynamo.Config{Table: "routes", Region: "us-east-1"}) {
		t.Fatalf("got %+v", c)
	}
}

func TestLoadConfigReportsEveryProblem(t *testing.T) {
	setRequired(t)
	t.Setenv("MQTT_PASSWORD", "")
	t.Setenv("REDIS_ADDR", " ")
	t.Setenv("TRACKING_TABLE", "")
	t.Setenv("AWS_REGION", "")
	t.Setenv("WS_MAX_CONNECTIONS", "0")
	t.Setenv("ORDER_QUERY_TIMEOUT", "fast")
	t.Setenv("LOG_LEVEL", "loud")
	_, err := loadConfig()
	if err == nil {
		t.Fatal("no error")
	}
	for _, want := range []string{"MQTT_PASSWORD", "REDIS_ADDR", "TRACKING_TABLE", "AWS_REGION", "WS_MAX_CONNECTIONS", "ORDER_QUERY_TIMEOUT", "LOG_LEVEL"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("%s is not reported: %v", want, err)
		}
	}
}
