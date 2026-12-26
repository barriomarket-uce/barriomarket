package httpserver

import (
	"net/http"
	"regexp"

	"github.com/google/uuid"
)

const correlationHeader = "X-Correlation-Id"

var correlationPattern = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)

// withCorrelationID takes X-Correlation-Id from the request, or creates one, and echoes it in the
// response, where the handlers read it.
func withCorrelationID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get(correlationHeader)
		if !correlationPattern.MatchString(id) {
			id = uuid.NewString()
		}
		w.Header().Set(correlationHeader, id)
		next.ServeHTTP(w, r)
	})
}
