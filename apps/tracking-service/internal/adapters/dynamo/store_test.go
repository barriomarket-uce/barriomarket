package dynamo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

var now = time.Unix(1_800_000_000, 0)

// request is what DynamoDB received.
type request struct {
	operation, authorization string
	body                     map[string]any
}

// fakeDynamo answers with the next step, and the last one from then on. A step is a JSON body or, with !
// first, the code of an error.
type fakeDynamo struct {
	*httptest.Server
	mu       sync.Mutex
	steps    []string
	requests []request
}

func newFakeDynamo(t *testing.T, steps ...string) *fakeDynamo {
	f := &fakeDynamo{steps: steps}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, operation, _ := strings.Cut(r.Header.Get("X-Amz-Target"), ".")
		req := request{operation: operation, authorization: r.Header.Get("Authorization")}
		_ = json.NewDecoder(r.Body).Decode(&req.body)
		f.mu.Lock()
		step := f.steps[min(len(f.requests), len(f.steps)-1)]
		f.requests = append(f.requests, req)
		f.mu.Unlock()
		w.Header().Set("Content-Type", "application/x-amz-json-1.0")
		if code, isError := strings.CutPrefix(step, "!"); isError {
			status := http.StatusBadRequest
			if code == "InternalServerError" {
				status = http.StatusInternalServerError
			}
			w.WriteHeader(status)
			step = `{"__type":"com.amazonaws.dynamodb.v20120810#` + code + `","message":"no"}`
		}
		_, _ = io.WriteString(w, step)
	}))
	t.Cleanup(f.Close)
	return f
}

// newStore never reads the credentials of the developer.
func newStore(t *testing.T, endpoint string) (*Store, prometheus.Gauge) {
	t.Helper()
	missing := filepath.Join(t.TempDir(), "none")
	t.Setenv("AWS_SHARED_CREDENTIALS_FILE", missing)
	t.Setenv("AWS_CONFIG_FILE", missing)
	t.Setenv("AWS_PROFILE", "")
	up := prometheus.NewGauge(prometheus.GaugeOpts{Name: "up"})
	s, err := New(t.Context(), Config{Table: "routes", Region: "us-east-1", Endpoint: endpoint}, prometheus.NewRegistry(), up,
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	return s, up
}

func staticCredentials(t *testing.T) {
	t.Setenv("AWS_ACCESS_KEY_ID", "local")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "local")
	t.Setenv("AWS_SESSION_TOKEN", "")
}

func point(ts int64) domain.TrackPoint {
	return domain.NewTrackPoint("trip-a", domain.Position{Lat: -0.18071234567891, Lon: -78.4, Ts: ts}, now)
}

func TestSave(t *testing.T) {
	staticCredentials(t)
	f := newFakeDynamo(t, `{"UnprocessedItems":{"routes":[{"PutRequest":{"Item":{"tripId":{"S":"trip-a"},"ts":{"N":"2"}}}}]}}`, `{}`)
	s, up := newStore(t, f.URL)
	speed, heading := 22.5, 0.0
	full := point(1)
	full.Position.Speed, full.Position.Heading = &speed, &heading
	unprocessed, err := s.Save(t.Context(), []domain.TrackPoint{full, point(2)})
	if err != nil || len(unprocessed) != 1 || unprocessed[0] != point(2) {
		t.Fatalf("%+v %v", unprocessed, err)
	}
	if testutil.ToFloat64(up) != 1 {
		t.Error("the history works")
	}
	body, _ := json.Marshal(f.requests[0].body["RequestItems"])
	want := `{"routes":[{"PutRequest":{"Item":{"expiresAt":{"N":"1802592000"},"heading":{"N":"0"},"lat":{"N":"-0.18071234567891"},` +
		`"lon":{"N":"-78.4"},"speed":{"N":"22.5"},"tripId":{"S":"trip-a"},"ts":{"N":"1"}}}},` +
		`{"PutRequest":{"Item":{"expiresAt":{"N":"1802592000"},"lat":{"N":"-0.18071234567891"},"lon":{"N":"-78.4"},` +
		`"tripId":{"S":"trip-a"},"ts":{"N":"2"}}}}]}`
	if f.requests[0].operation != "BatchWriteItem" || string(body) != want {
		t.Fatalf("%s %s", f.requests[0].operation, body)
	}
}

func TestSaveErrors(t *testing.T) {
	staticCredentials(t)
	for code, rejected := range map[string]bool{
		"AccessDeniedException": true, "ResourceNotFoundException": true, "ValidationException": true,
		"ExpiredTokenException": false, "UnrecognizedClientException": false,
		"ProvisionedThroughputExceededException": false, "ThrottlingException": false, "InternalServerError": false,
	} {
		t.Run(code, func(t *testing.T) {
			f := newFakeDynamo(t, "!"+code)
			s, up := newStore(t, f.URL)
			_, err := s.Save(t.Context(), []domain.TrackPoint{point(1)})
			if err == nil || errors.Is(err, ports.ErrHistoryRejected) != rejected {
				t.Fatalf("rejected must be %v: %v", rejected, err)
			}
			if len(f.requests) != 1 {
				t.Errorf("%d requests: the application repeats the writes, not the SDK", len(f.requests))
			}
			if testutil.ToFloat64(up) != 0 {
				t.Error("the history must show as down")
			}
			// Reads work again. That says nothing about the permission to write.
			f.mu.Lock()
			f.steps = []string{`{"Items":[],"Count":0}`}
			f.mu.Unlock()
			if _, err := s.Points(t.Context(), "trip-a", -1, 1, now); err != nil {
				t.Fatal(err)
			}
			if (testutil.ToFloat64(up) == 1) == rejected {
				t.Errorf("after a read, up = %v", testutil.ToFloat64(up))
			}
		})
	}
	t.Run("not reachable", func(t *testing.T) {
		f := newFakeDynamo(t, `{}`)
		f.Close()
		s, _ := newStore(t, f.URL)
		if _, err := s.Save(t.Context(), []domain.TrackPoint{point(1)}); err == nil || errors.Is(err, ports.ErrHistoryRejected) {
			t.Fatal(err)
		}
	})
}

func items(from, to int, last string) string {
	var out []string
	for ts := from; ts <= to; ts++ {
		out = append(out, fmt.Sprintf(`{"ts":{"N":"%d"},"lat":{"N":"1.5"},"lon":{"N":"2"},"speed":{"N":"3"}}`, ts))
	}
	page := `{"Items":[` + strings.Join(out, ",") + `]`
	if last != "" {
		page += `,"LastEvaluatedKey":{"tripId":{"S":"trip-a"},"ts":{"N":"` + last + `"}}`
	}
	return page + "}"
}

// Expired points are filtered after DynamoDB cuts the page: neither a short page nor an empty one is the end.
func TestPointsFollowsThePages(t *testing.T) {
	staticCredentials(t)
	f := newFakeDynamo(t, items(1, 0, "10"), items(1, 0, "20"), items(21, 22, "22"), items(23, 25, ""))
	s, _ := newStore(t, f.URL)
	got, err := s.Points(t.Context(), "trip-a", 0, 100, now)
	if err != nil || len(got) != 5 || got[0].Ts != 21 || got[4].Ts != 25 || got[0].Lat != 1.5 || *got[0].Speed != 3 || got[0].Heading != nil {
		t.Fatalf("%+v %v", got, err)
	}
	first, second := f.requests[0].body, f.requests[1].body
	if len(f.requests) != 4 || first["Limit"] != 100.0 || second["Limit"] != nil ||
		fmt.Sprint(second["ExclusiveStartKey"]) != "map[tripId:map[S:trip-a] ts:map[N:10]]" {
		t.Fatalf("%d requests; second: %v", len(f.requests), second)
	}
	if fmt.Sprint(first["ExpressionAttributeValues"]) != "map[:after:map[N:0] :now:map[N:1800000000] :tripId:map[S:trip-a]]" ||
		first["FilterExpression"] != "#expiresAt > :now" {
		t.Fatalf("query %v", first)
	}
}

func TestPointsStopsAtTheLimit(t *testing.T) {
	staticCredentials(t)
	f := newFakeDynamo(t, items(1, 2, "2"), items(3, 9, "9"))
	s, _ := newStore(t, f.URL)
	if got, err := s.Points(t.Context(), "trip-a", -1, 4, now); err != nil || len(got) != 4 || got[3].Ts != 4 || len(f.requests) != 2 {
		t.Fatalf("%d points in %d requests, %v", len(got), len(f.requests), err)
	}
}

func TestPointsRetriesOnce(t *testing.T) {
	staticCredentials(t)
	for name, c := range map[string]struct {
		steps    []string
		fails    bool
		requests int
	}{
		"recovers":  {[]string{"!InternalServerError", items(1, 1, "")}, false, 2},
		"gives up":  {[]string{"!InternalServerError"}, true, 2},
		"permanent": {[]string{"!AccessDeniedException"}, true, 1},
	} {
		t.Run(name, func(t *testing.T) {
			f := newFakeDynamo(t, c.steps...)
			s, _ := newStore(t, f.URL)
			if _, err := s.Points(t.Context(), "trip-a", -1, 4, now); (err != nil) != c.fails || len(f.requests) != c.requests {
				t.Fatalf("%d requests, %v", len(f.requests), err)
			}
		})
	}
}

func TestWatchReportsTheState(t *testing.T) {
	staticCredentials(t)
	f := newFakeDynamo(t, `{"Items":[]}`)
	s, up := newStore(t, f.URL)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); s.Watch(ctx) }()
	eventually(t, func() bool { return testutil.ToFloat64(up) == 1 })
	cancel()
	<-done
}

// ---- Credentials of the node

// fakeIMDS serves the credentials of the role.
type fakeIMDS struct {
	*httptest.Server
	mu   sync.Mutex
	key  string
	down bool
}

func newFakeIMDS(t *testing.T) *fakeIMDS {
	f := &fakeIMDS{key: "KEY1"}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		switch {
		case f.down:
			w.WriteHeader(http.StatusInternalServerError)
		case strings.HasSuffix(r.URL.Path, "/api/token"):
			w.Header().Set("X-Aws-Ec2-Metadata-Token-Ttl-Seconds", "21600")
			_, _ = io.WriteString(w, "token")
		case strings.HasSuffix(r.URL.Path, "/security-credentials/"):
			_, _ = io.WriteString(w, "LabRole")
		case strings.HasSuffix(r.URL.Path, "/LabRole"):
			_, _ = fmt.Fprintf(w, `{"Code":"Success","AccessKeyId":%q,"SecretAccessKey":"s","Token":"t","Expiration":%q}`,
				f.key, time.Now().Add(6*time.Hour).UTC().Format(time.RFC3339))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(f.Close)
	t.Setenv("AWS_ACCESS_KEY_ID", "")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "")
	t.Setenv("AWS_EC2_METADATA_DISABLED", "false")
	t.Setenv("AWS_EC2_METADATA_SERVICE_ENDPOINT", f.URL)
	return f
}

func (f *fakeIMDS) set(key string, down bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.key, f.down = key, down
}

func eventually(t *testing.T, done func() bool) {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); !done(); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("timed out")
		}
	}
}

// DynamoDB refuses the token before the expiration that IMDS gave. The SDK must ask IMDS again; if a new
// version stopped doing it, every attempt would use the same token.
func TestExpiredTokenIsRenewed(t *testing.T) {
	imds := newFakeIMDS(t)
	f := newFakeDynamo(t, "!ExpiredTokenException", `{}`)
	s, _ := newStore(t, f.URL)
	if _, err := s.Save(t.Context(), []domain.TrackPoint{point(1)}); err == nil || errors.Is(err, ports.ErrHistoryRejected) {
		t.Fatalf("an expired token is temporary: %v", err)
	}
	imds.set("KEY2", false)
	if _, err := s.Save(t.Context(), []domain.TrackPoint{point(1)}); err != nil {
		t.Fatal(err)
	}
	for i, key := range []string{"KEY1", "KEY2"} {
		if !strings.Contains(f.requests[i].authorization, "Credential="+key+"/") {
			t.Errorf("request %d without %s", i, key)
		}
	}
}

func TestIMDSDownIsTemporary(t *testing.T) {
	imds := newFakeIMDS(t)
	imds.set("KEY1", true)
	f := newFakeDynamo(t, `{}`)
	s, up := newStore(t, f.URL)
	save := func() error {
		ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
		defer cancel()
		_, err := s.Save(ctx, []domain.TrackPoint{point(1)})
		return err
	}
	if err := save(); err == nil || errors.Is(err, ports.ErrHistoryRejected) || testutil.ToFloat64(up) != 0 {
		t.Fatalf("got %v", err)
	}
	if len(f.requests) != 0 {
		t.Fatal("a request without credentials was sent")
	}
	imds.set("KEY1", false)
	eventually(t, func() bool {
		err := save()
		if errors.Is(err, ports.ErrHistoryRejected) {
			t.Fatal(err)
		}
		return err == nil
	})
}
