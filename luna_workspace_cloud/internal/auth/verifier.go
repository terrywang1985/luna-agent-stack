package auth

import (
	"context"
	"errors"
	"strings"
)

var ErrUnauthorized = errors.New("unauthorized")

type Identity struct {
	UserID  uint64
	Issuer  string
	Subject string
}

func (i Identity) Key() string {
	return i.Issuer + "\x00" + i.Subject
}

type Verifier interface {
	VerifyAuthorization(ctx context.Context, authorization string) (Identity, error)
}

type DevVerifier struct{}

func (DevVerifier) VerifyAuthorization(_ context.Context, authorization string) (Identity, error) {
	const prefix = "Bearer dev:"
	if !strings.HasPrefix(authorization, prefix) {
		return Identity{}, ErrUnauthorized
	}
	subject := strings.TrimSpace(strings.TrimPrefix(authorization, prefix))
	if subject == "" {
		return Identity{}, ErrUnauthorized
	}
	return Identity{Issuer: "dev", Subject: subject}, nil
}
