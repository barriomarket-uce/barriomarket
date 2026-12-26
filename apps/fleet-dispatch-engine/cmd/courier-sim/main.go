// Command courier-sim simulates courier apps over MQTT for local runs, the E2E test (BM-26) and
// the demo video (BM-25). Each simulated courier opens its own MQTT 5 connection with a Last Will
// (status OFFLINE), reports ONLINE and its position, and accepts, rejects or ignores the offers it
// receives. After accepting an offer it drives to the pickup point, reports PICKED_UP, drives to the
// dropoff point, reports DELIVERED and becomes ONLINE again. It is part of the module but not of the
// service image.
//
//	go run ./cmd/courier-sim -couriers 20 -mode accept
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type options struct {
	URL               string
	Username          string
	Password          string
	Couriers          int
	Prefix            string
	CenterLat         float64
	CenterLon         float64
	RadiusKm          float64
	Mode              Mode
	AcceptRatio       float64
	RejectRatio       float64
	ResponseDelay     time.Duration
	TelemetryInterval time.Duration
	MarkBusy          bool
	LegDuration       time.Duration
	StayAssigned      bool
	Duration          time.Duration
	ReportEvery       time.Duration
	Seed              uint64
}

func parseFlags(args []string) (options, error) {
	fs := flag.NewFlagSet("courier-sim", flag.ContinueOnError)
	o := options{}
	var center, mode string
	fs.StringVar(&o.URL, "url", envOr("MQTT_URL", "mqtt://localhost:1883"), "MQTT broker URL (env MQTT_URL)")
	fs.StringVar(&o.Username, "username", os.Getenv("MQTT_USERNAME"), "MQTT user (env MQTT_USERNAME)")
	fs.StringVar(&o.Password, "password", os.Getenv("MQTT_PASSWORD"), "MQTT password (env MQTT_PASSWORD)")
	fs.IntVar(&o.Couriers, "couriers", 20, "number of simulated couriers")
	fs.StringVar(&o.Prefix, "prefix", "sim-courier", "courier id prefix (ids are <prefix>-001, <prefix>-002, ...)")
	fs.StringVar(&center, "center", "-0.1807,-78.4678", "lat,lon around which couriers are placed (Quito)")
	fs.Float64Var(&o.RadiusKm, "radius-km", 2.0, "couriers are placed uniformly within this radius")
	fs.StringVar(&mode, "mode", "accept", "answer to offers: accept, reject, ignore or mixed")
	fs.Float64Var(&o.AcceptRatio, "accept-ratio", 0.7, "mixed mode: share of offers accepted")
	fs.Float64Var(&o.RejectRatio, "reject-ratio", 0.2, "mixed mode: share of offers rejected (the rest expire)")
	fs.DurationVar(&o.ResponseDelay, "response-delay", 200*time.Millisecond, "time a courier takes to answer")
	fs.DurationVar(&o.TelemetryInterval, "telemetry-interval", 5*time.Second, "telemetry period")
	fs.BoolVar(&o.MarkBusy, "mark-busy", true, "publish status BUSY after accepting an offer")
	fs.DurationVar(&o.LegDuration, "leg-duration", 15*time.Second,
		"time to reach the pickup point, and then the dropoff point")
	fs.BoolVar(&o.StayAssigned, "stay-assigned", false,
		"never report the pickup nor the delivery: accepted trips stay ASSIGNED")
	fs.DurationVar(&o.Duration, "duration", 0, "stop after this time (0: until Ctrl+C)")
	fs.DurationVar(&o.ReportEvery, "report-every", 10*time.Second, "period of the progress log")
	fs.Uint64Var(&o.Seed, "seed", 42, "random seed (positions and mixed answers)")
	if err := fs.Parse(args); err != nil {
		return o, err
	}
	var err error
	if o.CenterLat, o.CenterLon, err = parseCenter(center); err != nil {
		return o, err
	}
	if o.Mode, err = ParseMode(mode); err != nil {
		return o, err
	}
	if o.Couriers <= 0 || o.Couriers > 999 {
		return o, errors.New("couriers must be between 1 and 999")
	}
	if o.AcceptRatio < 0 || o.RejectRatio < 0 || o.AcceptRatio+o.RejectRatio > 1 {
		return o, errors.New("accept-ratio + reject-ratio must be between 0 and 1")
	}
	if o.LegDuration <= 0 {
		return o, errors.New("leg-duration must be positive")
	}
	return o, nil
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func parseCenter(s string) (float64, float64, error) {
	parts := strings.Split(s, ",")
	if len(parts) != 2 {
		return 0, 0, fmt.Errorf("center must be lat,lon: %q", s)
	}
	lat, err1 := strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
	lon, err2 := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
	if err1 != nil || err2 != nil || lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return 0, 0, fmt.Errorf("invalid center %q", s)
	}
	return lat, lon, nil
}

func main() {
	opts, err := parseFlags(os.Args[1:])
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return
		}
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if opts.Duration > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, opts.Duration)
		defer cancel()
	}

	rng := rand.New(rand.NewPCG(opts.Seed, opts.Seed^0x9e3779b97f4a7c15))
	stats := &Stats{}
	couriers := make([]*Courier, opts.Couriers)
	for i := range couriers {
		lat, lon := RandomPoint(rng, opts.CenterLat, opts.CenterLon, opts.RadiusKm)
		couriers[i] = NewCourier(fmt.Sprintf("%s-%03d", opts.Prefix, i+1), lat, lon, opts,
			NewDecider(opts.Mode, opts.AcceptRatio, opts.RejectRatio, rng.Uint64()), stats, log)
	}

	var wg sync.WaitGroup
	for _, c := range couriers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := c.Run(ctx); err != nil && ctx.Err() == nil {
				log.Error("courier stopped", "courierId", c.ID, "error", err)
			}
		}()
	}
	log.Info("courier simulator started", "couriers", opts.Couriers, "mode", opts.Mode, "url", opts.URL,
		"center", fmt.Sprintf("%.4f,%.4f", opts.CenterLat, opts.CenterLon), "radiusKm", opts.RadiusKm)

	ticker := time.NewTicker(opts.ReportEvery)
	defer ticker.Stop()
	for done := false; !done; {
		select {
		case <-ctx.Done():
			done = true
		case <-ticker.C:
			log.Info("progress", stats.Attrs()...)
		}
	}
	wg.Wait()
	log.Info("courier simulator stopped", stats.Attrs()...)
}
