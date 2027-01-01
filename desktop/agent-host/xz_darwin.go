package main

/*
#cgo LDFLAGS: -lcompression
#include <compression.h>
#include <stdlib.h>

// The stream only borrows dst and src for the length of one call.
static compression_status xz_step(compression_stream *s, uint8_t *dst, size_t *dst_size,
    const uint8_t *src, size_t *src_size, int last) {
	s->dst_ptr = dst;
	s->dst_size = *dst_size;
	s->src_ptr = src;
	s->src_size = *src_size;
	compression_status status = compression_stream_process(s, last ? COMPRESSION_STREAM_FINALIZE : 0);
	*dst_size = s->dst_size;
	*src_size = s->src_size;
	s->dst_ptr = NULL;
	s->src_ptr = NULL;
	return status;
}
*/
import "C"

import (
	"errors"
	"io"
	"unsafe"
)

// xzReader decompresses an .xz stream with the decoder macOS ships.
type xzReader struct {
	source io.Reader
	stream *C.compression_stream
	buffer []byte
	input  []byte
	eof    bool
	err    error
}

func newXZReader(source io.Reader) (*xzReader, error) {
	stream := (*C.compression_stream)(C.calloc(1, C.sizeof_compression_stream))
	if C.compression_stream_init(stream, C.COMPRESSION_STREAM_DECODE, C.COMPRESSION_LZMA) != C.COMPRESSION_STATUS_OK {
		C.free(unsafe.Pointer(stream))
		return nil, errors.New("cannot start the xz decoder")
	}
	return &xzReader{source: source, stream: stream, buffer: make([]byte, 256<<10)}, nil
}

func (r *xzReader) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	for r.err == nil {
		if len(r.input) == 0 && !r.eof {
			n, err := r.source.Read(r.buffer)
			r.input = r.buffer[:n]
			if err == io.EOF {
				r.eof = true
			} else if err != nil {
				r.err = err
				break
			}
		}
		var last C.int
		if r.eof {
			last = 1
		}
		before := len(r.input)
		free, left := C.size_t(len(p)), C.size_t(before)
		status := C.xz_step(r.stream, (*C.uint8_t)(&p[0]), &free, (*C.uint8_t)(unsafe.SliceData(r.input)), &left, last)
		r.input = r.input[before-int(left):]
		n := len(p) - int(free)
		switch {
		case status == C.COMPRESSION_STATUS_END:
			// Read to the end so that the caller's digest covers the whole file.
			if _, r.err = io.Copy(io.Discard, r.source); r.err == nil {
				r.err = io.EOF
			}
		case status != C.COMPRESSION_STATUS_OK:
			r.err = errors.New("invalid xz data")
		case r.eof && n == 0 && int(left) == before:
			r.err = io.ErrUnexpectedEOF
		}
		if n > 0 {
			return n, nil
		}
	}
	return 0, r.err
}

func (r *xzReader) Close() {
	if r.stream != nil {
		C.compression_stream_destroy(r.stream)
		C.free(unsafe.Pointer(r.stream))
		r.stream = nil
		r.err = errors.New("xz reader is closed")
	}
}
