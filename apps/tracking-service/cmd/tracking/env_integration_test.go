//go:build integration

package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/coder/websocket"
	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"
	"github.com/google/uuid"
	"github.com/hamba/avro/v2"
	"github.com/hamba/avro/v2/registry"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/network"
	dockerclient "github.com/moby/moby/client"
	"github.com/redis/go-redis/v9"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/tracking-service/internal/adapters/dynamo"
	"github.com/barriomarket/tracking-service/internal/adapters/kafka"
	"github.com/barriomarket/tracking-service/internal/adapters/kafka/events"
	"github.com/barriomarket/tracking-service/internal/adapters/redisstore"
	"github.com/barriomarket/tracking-service/internal/adapters/ws"
)

// Same images and versions as Compose and the academy manifests.
const (
	redisImage     = "redis:7.4-alpine"
	kafkaImage     = "apache/kafka:4.3.2"
	apicurioImage  = "apicurio/apicurio-registry:3.3.6"
	mosquittoImage = "eclipse-mosquitto:2.1.4-alpine"
	dynamoImage    = "amazon/dynamodb-local:3.3.2"

	mqttUser     = "tracking-it"
	mqttPassword = "tracking-it-password"
)

// Same configuration as the mosquitto-config ConfigMap (infra/k8s/academy/mosquitto.yaml).
const mosquittoConf = `listener 1883
protocol mqtt
allow_anonymous false
password_file /mosquitto/auth/passwd
persistence false
max_queued_messages 1000
set_tcp_nodelay true
`

// itEnv is the infrastructure shared by the integration tests.
type itEnv struct {
	mu         sync.Mutex
	containers []testcontainers.Container

	brokers     []string
	registryURL string
	redisAddr   string
	mqttURL     string
	history     dynamo.Config
	dynamo      testcontainers.Container

	producer *kgo.Client
	registry *registry.Client
	app      *autopaho.ConnectionManager // the courier apps
	redis    *redis.Client
	orders   *orderQuery
	lastTs   int64 // of the last position reported
}

var (
	envOnce sync.Once
	envErr  error
	shared  *itEnv
)

func TestMain(m *testing.M) {
	// Made-up credentials, whatever the machine has: a test must never reach a real table.
	for k, v := range map[string]string{"AWS_ACCESS_KEY_ID": "local", "AWS_SECRET_ACCESS_KEY": "local", "AWS_SESSION_TOKEN": "",
		"AWS_PROFILE": "", "AWS_CONFIG_FILE": "none", "AWS_SHARED_CREDENTIALS_FILE": "none"} {
		_ = os.Setenv(k, v)
	}
	code := m.Run()
	if shared != nil {
		for _, c := range shared.containers {
			_ = testcontainers.TerminateContainer(c)
		}
	}
	os.Exit(code)
}

// integrationEnv starts the containers once.
func integrationEnv(t *testing.T) *itEnv {
	t.Helper()
	envOnce.Do(func() {
		shared = &itEnv{orders: newOrderQuery()}
		table := terraformTable(t)
		if envErr = shared.start(context.Background()); envErr == nil {
			envErr = shared.createTable(context.Background(), table)
		}
	})
	if envErr != nil {
		t.Fatalf("integration environment: %v", envErr)
	}
	return shared
}

func (e *itEnv) run(ctx context.Context, image, port string, opts ...testcontainers.ContainerCustomizer) (string, error) {
	c, err := testcontainers.Run(ctx, image, opts...)
	if c != nil {
		e.mu.Lock()
		e.containers = append(e.containers, c)
		e.mu.Unlock()
	}
	if err != nil {
		return "", fmt.Errorf("%s: %w", image, err)
	}
	return c.PortEndpoint(ctx, port, "")
}

func (e *itEnv) start(ctx context.Context) error {
	tasks := []func() error{
		func() (err error) {
			e.redisAddr, err = e.run(ctx, redisImage, "6379/tcp", testcontainers.WithExposedPorts("6379/tcp"),
				testcontainers.WithWaitStrategy(wait.ForListeningPort("6379/tcp")))
			return err
		},
		func() error { return e.startKafka(ctx) },
		func() error {
			endpoint, err := e.run(ctx, apicurioImage, "8080/tcp", testcontainers.WithExposedPorts("8080/tcp", "9000/tcp"),
				testcontainers.WithWaitStrategy(wait.ForHTTP("/health/ready").WithPort("9000/tcp").WithStartupTimeout(3*time.Minute)))
			e.registryURL = "http://" + endpoint + "/apis/ccompat/v7"
			return err
		},
		func() error {
			endpoint, err := e.run(ctx, mosquittoImage, "1883/tcp", testcontainers.WithExposedPorts("1883/tcp"),
				testcontainers.WithFiles(testcontainers.ContainerFile{
					Reader: strings.NewReader(mosquittoConf), ContainerFilePath: "/mosquitto/config/mosquitto.conf", FileMode: 0o644,
				}),
				// Same steps as the passwd init container of the academy Deployment.
				testcontainers.WithEntrypoint("sh", "-c", "mkdir -p /mosquitto/auth && "+
					"mosquitto_passwd -b -c /mosquitto/auth/passwd "+mqttUser+" "+mqttPassword+" && "+
					"chown mosquitto:mosquitto /mosquitto/auth/passwd && chmod 0700 /mosquitto/auth/passwd && "+
					"exec mosquitto -c /mosquitto/config/mosquitto.conf"),
				testcontainers.WithWaitStrategy(wait.ForListeningPort("1883/tcp")))
			e.mqttURL = "mqtt://" + endpoint
			return err
		},
		func() error {
			c, err := testcontainers.Run(ctx, dynamoImage, testcontainers.WithExposedPorts("8000/tcp"),
				testcontainers.WithCmd("-jar", "DynamoDBLocal.jar", "-inMemory", "-sharedDb"),
				testcontainers.WithWaitStrategy(wait.ForListeningPort("8000/tcp")))
			if c != nil {
				e.mu.Lock()
				e.containers, e.dynamo = append(e.containers, c), c
				e.mu.Unlock()
			}
			if err != nil {
				return fmt.Errorf("%s: %w", dynamoImage, err)
			}
			endpoint, err := c.PortEndpoint(ctx, "8000/tcp", "http")
			e.history = dynamo.Config{Region: "us-east-1", Endpoint: endpoint}
			return err
		},
	}
	errs := make(chan error, len(tasks))
	for _, task := range tasks {
		go func() { errs <- task() }()
	}
	var failed error
	for range tasks {
		if err := <-errs; err != nil {
			failed = err
		}
	}
	if failed != nil {
		return failed
	}

	var err error
	if e.registry, err = registry.NewClient(e.registryURL); err != nil {
		return err
	}
	if e.producer, err = kgo.NewClient(kgo.SeedBrokers(e.brokers...), kgo.DefaultProduceTopic(kafka.FleetEventsTopic)); err != nil {
		return err
	}
	e.redis = redis.NewClient(&redis.Options{Addr: e.redisAddr})
	server, _ := url.Parse(e.mqttURL)
	if e.app, err = autopaho.NewConnection(ctx, autopaho.ClientConfig{
		ServerUrls: []*url.URL{server}, KeepAlive: 30, ConnectUsername: mqttUser, ConnectPassword: []byte(mqttPassword),
		ClientConfig: paho.ClientConfig{ClientID: "courier-apps"},
	}); err != nil {
		return err
	}
	return e.app.AwaitConnection(ctx)
}

// createTable creates the table as Terraform defines it. The service never does.
func (e *itEnv) createTable(ctx context.Context, table historyTable) error {
	cfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(e.history.Region))
	if err != nil {
		return err
	}
	db := dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) { o.BaseEndpoint = aws.String(e.history.Endpoint) })
	if _, err := db.CreateTable(ctx, &dynamodb.CreateTableInput{
		TableName: aws.String(table.name), BillingMode: types.BillingModePayPerRequest,
		AttributeDefinitions: []types.AttributeDefinition{
			{AttributeName: aws.String(table.hash), AttributeType: types.ScalarAttributeType(table.hashType)},
			{AttributeName: aws.String(table.sort), AttributeType: types.ScalarAttributeType(table.sortType)},
		},
		KeySchema: []types.KeySchemaElement{
			{AttributeName: aws.String(table.hash), KeyType: types.KeyTypeHash},
			{AttributeName: aws.String(table.sort), KeyType: types.KeyTypeRange},
		},
	}); err != nil {
		return err
	}
	e.history.Table = table.name
	_, err = db.UpdateTimeToLive(ctx, &dynamodb.UpdateTimeToLiveInput{TableName: aws.String(table.name),
		TimeToLiveSpecification: &types.TimeToLiveSpecification{AttributeName: aws.String(table.ttl), Enabled: aws.Bool(true)}})
	return err
}

// pauseDynamo freezes DynamoDB: the connections stay open and nothing answers, worse than a refused one.
func (e *itEnv) pauseDynamo(t *testing.T) (resume func()) {
	t.Helper()
	docker, err := testcontainers.NewDockerClientWithOpts(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	id := e.dynamo.GetContainerID()
	if _, err := docker.ContainerPause(t.Context(), id, dockerclient.ContainerPauseOptions{}); err != nil {
		t.Fatal(err)
	}
	resume = sync.OnceFunc(func() {
		if _, err := docker.ContainerUnpause(context.Background(), id, dockerclient.ContainerUnpauseOptions{}); err != nil {
			t.Error(err)
		}
		_ = docker.Close()
	})
	t.Cleanup(resume)
	return resume
}

func (e *itEnv) startKafka(ctx context.Context) error {
	// The external listener must advertise the host port, so it is chosen before the start.
	hostPort, err := freePort()
	if err != nil {
		return err
	}
	host := os.Getenv("TESTCONTAINERS_HOST_OVERRIDE") // set when the tests run inside a container
	if host == "" {
		host = "localhost"
	}
	_, err = e.run(ctx, kafkaImage, "9094/tcp", testcontainers.WithExposedPorts("9094/tcp"),
		testcontainers.WithEnv(map[string]string{
			"KAFKA_NODE_ID":                                  "1",
			"KAFKA_PROCESS_ROLES":                            "broker,controller",
			"KAFKA_LISTENERS":                                "PLAINTEXT://:9092,CONTROLLER://:9093,EXTERNAL://:9094",
			"KAFKA_ADVERTISED_LISTENERS":                     "PLAINTEXT://localhost:9092,EXTERNAL://" + host + ":" + hostPort,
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
			hc.PortBindings = network.PortMap{network.MustParsePort("9094/tcp"): {{HostPort: hostPort}}}
		}),
		testcontainers.WithWaitStrategy(wait.ForAll(
			wait.ForLog("Kafka Server started").WithStartupTimeout(2*time.Minute),
			// Same topic and partitions as infra/k8s/academy/kafka.yaml.
			wait.ForExec([]string{"/opt/kafka/bin/kafka-topics.sh", "--bootstrap-server", "localhost:9092", "--create",
				"--if-not-exists", "--topic", kafka.FleetEventsTopic, "--partitions", "6", "--replication-factor", "1"}).
				WithStartupTimeout(time.Minute))))
	e.brokers = []string{host + ":" + hostPort}
	return err
}

func freePort() (string, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	defer ln.Close()
	return strconv.Itoa(ln.Addr().(*net.TCPAddr).Port), nil
}

// orderQuery stands in for order-query-service, with its visibility rule.
type orderQuery struct {
	srv    *httptest.Server
	mu     sync.Mutex
	orders map[string]map[string]any
	down   bool
}

func newOrderQuery() *orderQuery {
	q := &orderQuery{orders: map[string]map[string]any{}}
	q.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q.mu.Lock()
		defer q.mu.Unlock()
		order, ok := q.orders[strings.TrimPrefix(r.URL.Path, "/api/v1/orders/")]
		groups := r.Header.Get("X-User-Groups")
		visible := strings.Contains(groups, "TENANT_") && order["tenantId"] == r.Header.Get("X-Tenant-Id") ||
			strings.Contains(groups, "CUSTOMER") && order["customerId"] == r.Header.Get("X-User-Id")
		switch {
		case q.down:
			w.WriteHeader(http.StatusInternalServerError)
		case !ok || !visible:
			w.WriteHeader(http.StatusNotFound)
		default:
			_ = json.NewEncoder(w).Encode(order)
		}
	}))
	return q
}

func (q *orderQuery) setStatus(order, status string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.orders[order]["status"] = status
}

func (q *orderQuery) setDown(down bool) { q.mu.Lock(); q.down = down; q.mu.Unlock() }

// ---- Replicas

type replica struct {
	*service
	t    *testing.T
	base string
	stop func()
}

// startReplica runs one replica of the service until the end of the test.
func (e *itEnv) startReplica(t *testing.T, change func(*config)) *replica {
	t.Helper()
	cfg := config{
		HTTPAddr: "127.0.0.1:0", KafkaBrokers: e.brokers, SchemaRegistryURL: e.registryURL, RedisAddr: e.redisAddr,
		OrderQueryURL: e.orders.srv.URL, OrderQueryTimeout: time.Second,
		MQTTURL: e.mqttURL, MQTTUsername: mqttUser, MQTTPassword: mqttPassword, MQTTWorkers: 4,
		History:        e.history,
		MaxConnections: 100, ShutdownTimeout: 10 * time.Second, WebSocket: ws.DefaultConfig(),
		Feed: redisstore.FeedConfig{IdleCheck: 500 * time.Millisecond, PingTimeout: time.Second, RetryBackoff: 100 * time.Millisecond},
	}
	if change != nil {
		change(&cfg)
	}
	log := slog.New(slog.NewJSONHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	s, err := startService(t.Context(), cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	r := &replica{service: s, t: t, base: s.server.Addr()}
	stop := sync.OnceFunc(func() {
		ctx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
		defer cancel()
		s.Stop(ctx)
	})
	r.stop = stop
	t.Cleanup(stop)
	r.eventually("ready", func() bool { return r.get("/health/ready") == http.StatusOK })
	return r
}

func (r *replica) get(path string) int {
	resp, err := http.Get("http://" + r.base + path)
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return resp.StatusCode
}

func (r *replica) eventually(what string, done func() bool) {
	r.t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for !done() {
		if time.Now().After(deadline) {
			r.t.Fatalf("timed out: %s", what)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// metric sums the samples of a metric whose labels contain every given value.
func (r *replica) metric(name string, labels ...string) float64 {
	r.t.Helper()
	families, err := r.registry.Gather()
	if err != nil {
		r.t.Fatal(err)
	}
	total := 0.0
	for _, f := range families {
		if f.GetName() != name {
			continue
		}
	samples:
		for _, m := range f.GetMetric() {
			for _, want := range labels {
				found := false
				for _, l := range m.GetLabel() {
					found = found || l.GetValue() == want
				}
				if !found {
					continue samples
				}
			}
			total += m.GetCounter().GetValue() + m.GetGauge().GetValue() + float64(m.GetHistogram().GetSampleCount())
		}
	}
	return total
}

// ---- Scenario

// delivery is an order in transit.
type delivery struct{ tenant, customer, order, trip, courier string }

// newDelivery registers an order in transit in order-query-service. No event is published.
func (e *itEnv) newDelivery(courier string) delivery {
	d := delivery{uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), courier}
	e.orders.mu.Lock()
	defer e.orders.mu.Unlock()
	e.orders.orders[d.order] = map[string]any{
		"orderId": d.order, "tenantId": d.tenant, "customerId": d.customer, "status": "IN_TRANSIT",
		"tripId": d.trip, "courierId": courier, "assignedAt": time.Now().Add(-time.Second).UTC().Format(time.RFC3339Nano),
	}
	return d
}

func newCourier() string { return "courier-" + uuid.NewString()[:8] }

func (e *itEnv) publish(t *testing.T, tenant string, schema avro.Schema, event any) {
	t.Helper()
	id, _, err := e.registry.CreateSchema(t.Context(), kafka.FleetEventsTopic+"-"+schema.(avro.NamedSchema).FullName(), schema.String())
	if err != nil {
		t.Fatal(err)
	}
	body, err := avro.Marshal(schema, event)
	if err != nil {
		t.Fatal(err)
	}
	value := append(binary.BigEndian.AppendUint32([]byte{0}, uint32(id)), body...)
	if err := e.producer.ProduceSync(t.Context(), &kgo.Record{Key: []byte(tenant), Value: value}).FirstErr(); err != nil {
		t.Fatal(err)
	}
}

func (e *itEnv) tripStarted(t *testing.T, d delivery) {
	t.Helper()
	event := events.TripStarted{EventID: uuid.NewString(), TripID: d.trip, OrderID: d.order, TenantID: d.tenant,
		CourierID: d.courier, OccurredAt: time.Now(), Version: 3}
	e.publish(t, d.tenant, event.Schema(), event)
}

func (e *itEnv) tripCompleted(t *testing.T, d delivery) {
	t.Helper()
	event := events.TripCompleted{EventID: uuid.NewString(), TripID: d.trip, OrderID: d.order, TenantID: d.tenant,
		CourierID: d.courier, OccurredAt: time.Now(), Version: 4}
	e.publish(t, d.tenant, event.Schema(), event)
}

// report publishes a position of the courier app and returns its time. The time is always later than the
// one of the previous call: on a fast machine two calls fit in one millisecond, and the service drops a
// repeated ts.
func (e *itEnv) report(t *testing.T, courier string, lat float64) int64 {
	t.Helper()
	for time.Now().UnixMilli() <= e.lastTs {
		time.Sleep(100 * time.Microsecond)
	}
	ts := time.Now().UnixMilli()
	e.lastTs = ts
	payload := fmt.Sprintf(`{"lat":%g,"lon":-78.44,"ts":%d,"speed":20,"heading":90,"battery":77}`, lat, ts)
	if _, err := e.app.Publish(t.Context(), &paho.Publish{Topic: "couriers/" + courier + "/telemetry", Payload: []byte(payload)}); err != nil {
		t.Fatal(err)
	}
	return ts
}

// ---- Client

type ticketAnswer struct {
	status      int
	Ticket      string `json:"ticket"`
	OrderStatus string `json:"orderStatus"`
}

// setIdentity sends what Kong sends: the token of a customer has no tenant.
func setIdentity(req *http.Request, tenant, user, groups string) {
	if groups != "CUSTOMER" {
		req.Header.Set("X-Tenant-Id", tenant)
	}
	req.Header.Set("X-User-Id", user)
	req.Header.Set("X-User-Groups", groups)
}

func (r *replica) ticket(d delivery, user, groups string) ticketAnswer {
	r.t.Helper()
	req, _ := http.NewRequest(http.MethodPost, "http://"+r.base+"/api/v1/tracking/orders/"+d.order+"/tickets", nil)
	setIdentity(req, d.tenant, user, groups)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer resp.Body.Close()
	answer := ticketAnswer{status: resp.StatusCode}
	if err := json.NewDecoder(resp.Body).Decode(&answer); err != nil {
		r.t.Fatal(err)
	}
	return answer
}

func (r *replica) dial(ticket string) (*websocket.Conn, int, error) {
	conn, resp, err := websocket.Dial(r.t.Context(), "ws://"+r.base+"/ws/v1/tracking",
		&websocket.DialOptions{Subprotocols: []string{ws.Subprotocol, ticket}})
	status := 0
	if resp != nil {
		status = resp.StatusCode
	}
	return conn, status, err
}

type trackAnswer struct {
	status      int
	OrderID     string  `json:"orderId"`
	TripID      string  `json:"tripId"`
	Status      any     `json:"status"`
	OrderStatus string  `json:"orderStatus"`
	Points      []frame `json:"points"`
	NextAfter   *int64  `json:"nextAfter"`
}

func (r *replica) track(d delivery, user, groups, query string) trackAnswer {
	r.t.Helper()
	req, _ := http.NewRequest(http.MethodGet, "http://"+r.base+"/api/v1/tracking/orders/"+d.order+"/track"+query, nil)
	setIdentity(req, d.tenant, user, groups)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer resp.Body.Close()
	answer := trackAnswer{status: resp.StatusCode}
	if err := json.NewDecoder(resp.Body).Decode(&answer); err != nil {
		r.t.Fatal(err)
	}
	return answer
}

// route reads every page and returns the ts of the points and the size of each page.
func (r *replica) route(d delivery, limit int) (times []int64, pages []int) {
	r.t.Helper()
	query := "?limit=" + strconv.Itoa(limit)
	for {
		page := r.track(d, d.customer, "CUSTOMER", query)
		if page.status != http.StatusOK || page.TripID != d.trip || page.OrderID != d.order {
			r.t.Fatalf("route: %+v", page)
		}
		pages = append(pages, len(page.Points))
		for _, p := range page.Points {
			times = append(times, p.Ts)
		}
		if page.NextAfter == nil {
			return times, pages
		}
		query = fmt.Sprintf("?limit=%d&after=%d", limit, *page.NextAfter)
	}
}

type frame struct {
	Type    string  `json:"type"`
	OrderID string  `json:"orderId"`
	TripID  string  `json:"tripId"`
	Lat     float64 `json:"lat"`
	Ts      int64   `json:"ts"`
}

// client reads its connection in the background.
type client struct {
	t      *testing.T
	conn   *websocket.Conn
	frames chan frame
	closed chan websocket.StatusCode
}

// follow gets a ticket as the customer and connects.
func (r *replica) follow(d delivery) *client {
	r.t.Helper()
	answer := r.ticket(d, d.customer, "CUSTOMER")
	if answer.status != http.StatusCreated {
		r.t.Fatalf("ticket: %+v", answer)
	}
	conn, status, err := r.dial(answer.Ticket)
	if err != nil {
		r.t.Fatalf("connect: %d %v", status, err)
	}
	r.t.Cleanup(func() { _ = conn.CloseNow() })
	c := &client{t: r.t, conn: conn, frames: make(chan frame, 1000), closed: make(chan websocket.StatusCode, 1)}
	go func() {
		for {
			_, body, err := conn.Read(context.Background())
			if err != nil {
				c.closed <- websocket.CloseStatus(err)
				return
			}
			var f frame
			decoder := json.NewDecoder(bytes.NewReader(body))
			if err := decoder.Decode(&f); err != nil {
				c.t.Errorf("frame %s: %v", body, err)
			}
			if bytes.Contains(body, []byte("courier")) || bytes.Contains(body, []byte("battery")) {
				c.t.Errorf("private data in %s", body)
			}
			c.frames <- f
		}
	}()
	return c
}

func (c *client) next() frame {
	c.t.Helper()
	select {
	case f := <-c.frames:
		return f
	case <-time.After(10 * time.Second):
		c.t.Fatal("no message")
		return frame{}
	}
}

func (c *client) closeCode() websocket.StatusCode {
	c.t.Helper()
	select {
	case code := <-c.closed:
		return code
	case <-time.After(10 * time.Second):
		c.t.Fatal("the connection was not closed")
		return 0
	}
}
