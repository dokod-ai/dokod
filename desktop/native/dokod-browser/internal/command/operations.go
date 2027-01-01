package command

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

// What each command takes. The cloud Browser has the same operations: this is a copy of
// operations.json of @dokod/page-driver, which dokod.app checks the values by.
//
//go:embed operations.json
var operationsJSON []byte

type operation struct {
	Properties properties `json:"properties"`
	Required   []string   `json:"required"`
}

// property is one argument of an operation.
type property struct {
	name        string
	Type        string   `json:"type"`
	Description string   `json:"description"`
	Enum        []string `json:"enum"`
	Minimum     *int     `json:"minimum"`
	Maximum     *int     `json:"maximum"`
	Default     *int     `json:"default"`
	Only        *struct {
		Host string `json:"host"`
	} `json:"only"`
}

// properties are those that the local browser has, in the order of the file.
type properties []property

func (list *properties) UnmarshalJSON(data []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	if _, err := decoder.Token(); err != nil {
		return err
	}
	for decoder.More() {
		name, err := decoder.Token()
		if err != nil {
			return err
		}
		item := property{name: name.(string)}
		if err := decoder.Decode(&item); err != nil {
			return err
		}
		if item.Only == nil || item.Only.Host == "local" {
			*list = append(*list, item)
		}
	}
	return nil
}

var operations = func() map[string]operation {
	var all map[string]operation
	if err := json.Unmarshal(operationsJSON, &all); err != nil {
		panic(err)
	}
	return all
}()

// flag is the name of the flag that gives the argument.
func (p property) flag() string {
	switch p.name {
	case "tab_id":
		return "tab"
	case "files":
		return "file"
	}
	return strings.ReplaceAll(p.name, "_", "-")
}

// value stands in the help for what the flag takes. It is empty for one that takes nothing.
func (p property) value() string {
	switch {
	case p.name == "files":
		return "name=path"
	case p.name == "output":
		return "path"
	case strings.HasSuffix(p.name, "_id"):
		return "id"
	case p.Type == "boolean":
		return ""
	case p.Type == "integer":
		return "n"
	case p.Type == "array":
		return "a,b"
	}
	return "text"
}

// help is what operations.json says about the argument.
func (p property) help() string {
	text := strings.NewReplacer("{", "", "}", "").Replace(p.Description)
	if p.Minimum != nil && p.Maximum != nil {
		text += fmt.Sprintf(" From %d to %d.", *p.Minimum, *p.Maximum)
	}
	if p.Default != nil {
		text += fmt.Sprintf(" Default: %d.", *p.Default)
	}
	return text
}
