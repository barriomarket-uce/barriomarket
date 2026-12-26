package fleetv1

import (
	"path/filepath"
	"testing"

	"github.com/bufbuild/protocompile"
	"google.golang.org/protobuf/encoding/prototext"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"
)

// contractsDir is libs/contracts/proto relative to this package.
var contractsDir = filepath.Join("..", "..", "..", "..", "..", "..", "libs", "contracts", "proto")

// TestGeneratedCodeMatchesContract fails when dispatch.proto changed without regenerating the code
// (npx nx run fleet-dispatch-engine:generate).
func TestGeneratedCodeMatchesContract(t *testing.T) {
	compiler := protocompile.Compiler{
		Resolver: protocompile.WithStandardImports(&protocompile.SourceResolver{ImportPaths: []string{contractsDir}}),
	}
	files, err := compiler.Compile(t.Context(), "barriomarket/fleet/v1/dispatch.proto")
	if err != nil {
		t.Fatalf("compile the contract: %v", err)
	}
	contract, generated := comparable(files[0]), comparable(File_barriomarket_fleet_v1_dispatch_proto)
	if !proto.Equal(contract, generated) {
		t.Fatalf("the generated code is out of date; run the generate target\ncontract:\n%s\ngenerated:\n%s",
			prototext.Format(contract), prototext.Format(generated))
	}
}

// comparable returns the descriptor without the positions in the source.
func comparable(file protoreflect.FileDescriptor) *descriptorpb.FileDescriptorProto {
	fd := protodesc.ToFileDescriptorProto(file)
	fd.SourceCodeInfo = nil
	return fd
}
