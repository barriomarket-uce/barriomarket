//go:build integration

package redisstore

import (
	"testing"

	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
)

// TestIntegrationStoreOnRedis runs the same cases on the real Redis: its Lua and cjson are not the ones
// of miniredis.
func TestIntegrationStoreOnRedis(t *testing.T) {
	c, err := testcontainers.Run(t.Context(), "redis:7.4-alpine", testcontainers.WithExposedPorts("6379/tcp"),
		testcontainers.WithWaitStrategy(wait.ForListeningPort("6379/tcp")))
	testcontainers.CleanupContainer(t, c)
	if err != nil {
		t.Fatal(err)
	}
	addr, err := c.PortEndpoint(t.Context(), "6379/tcp", "")
	if err != nil {
		t.Fatal(err)
	}
	rdb := NewClient(addr)
	t.Cleanup(func() { _ = rdb.Close() })
	storeContract(t, func(t *testing.T) *Store {
		if err := rdb.FlushDB(t.Context()).Err(); err != nil {
			t.Fatal(err)
		}
		return New(rdb)
	})
}
