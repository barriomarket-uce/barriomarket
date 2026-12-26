//go:build integration

package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/network"
	"github.com/redis/go-redis/v9"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/postgres"
)

// Same images and versions as Compose and the academy manifests.
const (
	postgisImage   = "postgis/postgis:16-3.5-alpine"
	redisImage     = "redis:7.4-alpine"
	kafkaImage     = "apache/kafka:4.3.2"
	apicurioImage  = "apicurio/apicurio-registry:3.3.6"
	mosquittoImage = "eclipse-mosquitto:2.1.4-alpine"

	mqttUser     = "fleet-it"
	mqttPassword = "fleet-it-password"

	// Offer TTL of the tests: short enough to exercise expiry (case c).
	testOfferTTL = 2 * time.Second
)

// Same configuration as the mosquitto-config ConfigMap (infra/k8s/academy/mosquitto.yaml).
const mosquittoConf = `listener 1883
protocol mqtt
allow_anonymous false
password_file /mosquitto/auth/passwd
persistence false
max_queued_messages 1000
`

// itEnv is the infrastructure plus one running engine, shared by every integration test.
type itEnv struct {
	containers []testcontainers.Container

	brokers     []string
	registryURL string
	redisAddr   string
	mqttURL     string
	db          postgres.Config

	pool   *pgxpool.Pool // svc_fleet, search_path fleet
	redis  *redis.Client
	serde  *kafka.Serde
	engine *engine
}

var (
	envOnce sync.Once
	envErr  error
	shared  *itEnv
)

func TestMain(m *testing.M) {
	code := m.Run()
	if shared != nil {
		shared.teardown()
	}
	os.Exit(code)
}

// integrationEnv starts the containers and the engine once.
func integrationEnv(t *testing.T) *itEnv {
	t.Helper()
	envOnce.Do(func() {
		shared = &itEnv{}
		envErr = shared.start(context.Background())
	})
	if envErr != nil {
		t.Fatalf("integration environment: %v", envErr)
	}
	return shared
}

func (e *itEnv) start(ctx context.Context) error {
	type result struct {
		name string
		err  error
	}
	results := make(chan result, 5)
	var mu sync.Mutex
	track := func(c testcontainers.Container) {
		mu.Lock()
		e.containers = append(e.containers, c)
		mu.Unlock()
	}
	run := func(name string, fn func() error) {
		go func() { results <- result{name, fn()} }()
	}

	run("postgres", func() error { return e.startPostgres(ctx, track) })
	run("redis", func() error {
		c, err := testcontainers.Run(ctx, redisImage,
			testcontainers.WithExposedPorts("6379/tcp"),
			testcontainers.WithWaitStrategy(wait.ForListeningPort("6379/tcp")))
		if c != nil {
			track(c)
		}
		if err != nil {
			return err
		}
		e.redisAddr, err = c.PortEndpoint(ctx, "6379/tcp", "")
		return err
	})
	run("kafka", func() error {
		// The external listener must advertise the host port, so it is chosen before the start.
		hostPort, err := freePort()
		if err != nil {
			return err
		}
		c, err := testcontainers.Run(ctx, kafkaImage,
			testcontainers.WithExposedPorts("9094/tcp"),
			testcontainers.WithEnv(map[string]string{
				"KAFKA_NODE_ID":                                  "1",
				"KAFKA_PROCESS_ROLES":                            "broker,controller",
				"KAFKA_LISTENERS":                                "PLAINTEXT://:9092,CONTROLLER://:9093,EXTERNAL://:9094",
				"KAFKA_ADVERTISED_LISTENERS":                     "PLAINTEXT://localhost:9092,EXTERNAL://localhost:" + hostPort,
				"KAFKA_LISTENER_SECURITY_PROTOCOL_MAP":           "CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT,EXTERNAL:PLAINTEXT",
				"KAFKA_CONTROLLER_LISTENER_NAMES":                "CONTROLLER",
				"KAFKA_CONTROLLER_QUORUM_VOTERS":                 "1@localhost:9093",
				"KAFKA_INTER_BROKER_LISTENER_NAME":               "PLAINTEXT",
				"KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR":         "1",
				"KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR": "1",
				"KAFKA_TRANSACTION_STATE_LOG_MIN_ISR":            "1",
				"KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS":         "0",
			}),
			testcontainers.WithHostConfigModifier(func(hc *container.HostConfig) {
				hc.PortBindings = network.PortMap{
					network.MustParsePort("9094/tcp"): {{HostPort: hostPort}},
				}
			}),
			testcontainers.WithWaitStrategy(wait.ForLog("Kafka Server started").WithStartupTimeout(2*time.Minute)))
		if c != nil {
			track(c)
		}
		if err != nil {
			return err
		}
		e.brokers = []string{"localhost:" + hostPort}
		// Same topics and partitions as infra/k8s/academy/kafka.yaml.
		for _, topic := range []string{kafka.OrderReadyTopic, kafka.FleetEventsTopic} {
			code, out, err := c.Exec(ctx, []string{"/opt/kafka/bin/kafka-topics.sh", "--bootstrap-server", "localhost:9092",
				"--create", "--if-not-exists", "--topic", topic, "--partitions", "6", "--replication-factor", "1"})
			if err != nil || code != 0 {
				body, _ := io.ReadAll(out)
				return fmt.Errorf("create topic %s: exit %d %v %s", topic, code, err, body)
			}
		}
		return nil
	})
	run("apicurio", func() error {
		c, err := testcontainers.Run(ctx, apicurioImage,
			testcontainers.WithExposedPorts("8080/tcp", "9000/tcp"),
			testcontainers.WithWaitStrategy(wait.ForHTTP("/health/ready").WithPort("9000/tcp").
				WithStartupTimeout(3*time.Minute)))
		if c != nil {
			track(c)
		}
		if err != nil {
			return err
		}
		endpoint, err := c.PortEndpoint(ctx, "8080/tcp", "http")
		e.registryURL = endpoint + "/apis/ccompat/v7"
		return err
	})
	run("mosquitto", func() error {
		c, err := testcontainers.Run(ctx, mosquittoImage,
			testcontainers.WithExposedPorts("1883/tcp"),
			testcontainers.WithFiles(testcontainers.ContainerFile{
				Reader: strings.NewReader(mosquittoConf), ContainerFilePath: "/mosquitto/config/mosquitto.conf", FileMode: 0o644,
			}),
			// Same steps as the passwd init container of the academy Deployment.
			testcontainers.WithEntrypoint("sh", "-c", "mkdir -p /mosquitto/auth && "+
				"mosquitto_passwd -b -c /mosquitto/auth/passwd "+mqttUser+" "+mqttPassword+" && "+
				"chown mosquitto:mosquitto /mosquitto/auth/passwd && chmod 0700 /mosquitto/auth/passwd && "+
				"exec mosquitto -c /mosquitto/config/mosquitto.conf"),
			testcontainers.WithWaitStrategy(wait.ForListeningPort("1883/tcp")))
		if c != nil {
			track(c)
		}
		if err != nil {
			return err
		}
		endpoint, err := c.PortEndpoint(ctx, "1883/tcp", "")
		e.mqttURL = "mqtt://" + endpoint
		return err
	})

	var errs []string
	for range 5 {
		if r := <-results; r.err != nil {
			errs = append(errs, r.name+": "+r.err.Error())
		}
	}
	if len(errs) > 0 {
		return fmt.Errorf("start containers: %s", strings.Join(errs, "; "))
	}

	var err error
	if e.serde, err = kafka.NewSerde(e.registryURL); err != nil {
		return err
	}
	e.redis = redis.NewClient(&redis.Options{Addr: e.redisAddr})

	log := slog.New(slog.NewJSONHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	if e.engine, err = startEngine(ctx, e.config(), log); err != nil {
		return fmt.Errorf("start engine: %w", err)
	}
	if e.pool, err = postgres.NewPool(ctx, e.db); err != nil {
		return err
	}
	return nil
}

// freePort returns a TCP port that is free on the host.
func freePort() (string, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	defer ln.Close()
	return strconv.Itoa(ln.Addr().(*net.TCPAddr).Port), nil
}

func (e *itEnv) startPostgres(ctx context.Context, track func(testcontainers.Container)) error {
	schemas, err := filepath.Abs(filepath.Join("..", "..", "..", "..", "infra", "sql", "bm-schemas.sql"))
	if err != nil {
		return err
	}
	c, err := tcpostgres.Run(ctx, postgisImage,
		tcpostgres.WithDatabase("barriomarket"),
		tcpostgres.WithUsername("bm_admin"),
		tcpostgres.WithPassword("bm-test-admin"),
		tcpostgres.BasicWaitStrategies(),
		testcontainers.WithFiles(testcontainers.ContainerFile{
			HostFilePath: schemas, ContainerFilePath: "/schemas/bm-schemas.sql", FileMode: 0o644,
		}))
	if c != nil {
		track(c)
	}
	if err != nil {
		return err
	}
	// Runs the shared SQL exactly as Compose and up.sh do (one dev password per role).
	cmd := []string{"psql", "-v", "ON_ERROR_STOP=1", "-U", "bm_admin", "-d", "barriomarket"}
	for _, role := range []string{"auth", "order_cmd", "order_qry", "payment", "inventory", "catalog", "fleet",
		"billing", "notification", "reporting", "ai", "merchant", "n8n", "backup"} {
		cmd = append(cmd, "-v", "pw_"+role+"=dev_"+role)
	}
	cmd = append(cmd, "-f", "/schemas/bm-schemas.sql")
	code, out, err := c.Exec(ctx, cmd)
	if err != nil || code != 0 {
		body, _ := io.ReadAll(out)
		return fmt.Errorf("bm-schemas.sql: exit %d %v %s", code, err, body)
	}
	host, err := c.Host(ctx)
	if err != nil {
		return err
	}
	port, err := c.MappedPort(ctx, "5432/tcp")
	if err != nil {
		return err
	}
	portNum, _ := strconv.Atoi(port.Port())
	e.db = postgres.Config{Host: host, Port: portNum, Database: "barriomarket", User: "svc_fleet",
		Password: "dev_fleet", SSLMode: "disable", MaxConns: 5}
	return nil
}

func (e *itEnv) config() config {
	return config{
		HTTPAddr:          "127.0.0.1:0",
		GRPCAddr:          "127.0.0.1:0",
		LogLevel:          slog.LevelWarn,
		DBHost:            e.db.Host,
		DBPort:            e.db.Port,
		DBName:            e.db.Database,
		DBUser:            e.db.User,
		DBPassword:        e.db.Password,
		DBSSLMode:         e.db.SSLMode,
		DBMaxConns:        5,
		KafkaBrokers:      e.brokers,
		SchemaRegistryURL: e.registryURL,
		RedisAddr:         e.redisAddr,
		MQTTURL:           e.mqttURL,
		MQTTUsername:      mqttUser,
		MQTTPassword:      mqttPassword,
		MQTTWorkers:       4,
		DispatchWorkers:   8,
		DispatchTimeout:   400 * time.Millisecond,
		DispatchRadiusKm:  3,
		OfferTTL:          testOfferTTL,
		StaleSearching:    5 * time.Second,
		ReaperInterval:    200 * time.Millisecond,
		ReaperBatch:       20,
		ShutdownTimeout:   10 * time.Second,
	}
}

func (e *itEnv) teardown() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if e.engine != nil {
		e.engine.Stop(ctx)
	}
	if e.pool != nil {
		e.pool.Close()
	}
	if e.redis != nil {
		_ = e.redis.Close()
	}
	for _, c := range e.containers {
		_ = testcontainers.TerminateContainer(c)
	}
}
