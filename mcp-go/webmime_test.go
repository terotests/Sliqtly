// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"mime"
	"testing"
)

// the types the browser checks are ours, not the computer's table's (the
// Windows smoke test sets .mjs to text/plain in the registry and asks)
func TestWebTypes(t *testing.T) {
	for ext, want := range webTypes {
		if got := mime.TypeByExtension(ext); got != want {
			t.Errorf("%s: %q, want %q", ext, got, want)
		}
	}
}
