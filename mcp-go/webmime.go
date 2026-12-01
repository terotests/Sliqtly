// SPDX-License-Identifier: AGPL-3.0-or-later

// The content types of the files a browser checks strictly, the same on
// every computer. Package mime takes the computer's own table over its
// built-in one: on Windows the registry, where an installed program can
// have set .mjs (and others) to text/plain, and the browser then refuses
// the editor's module scripts ("Failed to load module script"). Go only
// corrects .js there (golang.org/issue/32350).

package main

import "mime"

var webTypes = map[string]string{
	".js":   "text/javascript; charset=utf-8",
	".mjs":  "text/javascript; charset=utf-8",
	".wasm": "application/wasm",
	".css":  "text/css; charset=utf-8",
	".html": "text/html; charset=utf-8",
	".htm":  "text/html; charset=utf-8",
	".json": "application/json",
	".svg":  "image/svg+xml",
}

func init() {
	// AddExtensionType reads the computer's table first, so these win
	for ext, typ := range webTypes {
		if err := mime.AddExtensionType(ext, typ); err != nil {
			panic(err)
		}
	}
}
