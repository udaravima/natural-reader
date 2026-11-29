# Rich Markdown sample

A neutral test document for the rich Markdown display: coloured code, diffs, callouts, inline code, tables and
diagrams. Open it with the Header upload button, then check each section below. It names only invented systems
and uses `example.com` for every address.

## Inline code and a table

Run `npm run build`, then open `dist/index.html`. A setting such as `MAX_ITEMS=20` and a path such as
`/var/lib/example/data` should each sit in a small pill, and a block of code (below) should not.

| Component | Role | Port | Notes |
|-----------|------|-----:|-------|
| `gateway` | Accepts requests | 8080 | Public side |
| `worker` | Runs jobs | 9090 | Reads the `jobs` queue |
| `store` | Keeps records | 5432 | Not reachable from outside |

## Callouts

> [!NOTE]
> A note: background the reader may want, but nothing breaks without it.

> [!TIP]
> A tip: a shortcut that saves a step.

> [!IMPORTANT]
> Important: something the reader needs to know to get the result they want.

> [!WARNING]
> Warning: this step changes data that is hard to get back.

> [!CAUTION]
> Caution: running this twice deletes the first run's output.

> A plain quotation. It stays an ordinary blockquote with no icon.

## Code, by language

```bash
#!/usr/bin/env bash
set -euo pipefail
for f in ./inbox/*.txt; do
  echo "processing ${f}"   # a comment
done
```

```python
from dataclasses import dataclass

@dataclass
class Item:
    name: str
    price: float = 0.0

def total(items: list[Item]) -> float:
    """Add up the prices."""
    return sum(i.price for i in items)
```

```javascript
const greet = (name = "world") => `Hello, ${name}!`;
console.log(greet("example"), 42, true, null);
```

```typescript
interface Point { x: number; y: number }
export function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
```

```json
{ "name": "demo", "version": "1.0.0", "private": true, "tags": ["a", "b"], "limit": 20, "debug": false }
```

```yaml
service:
  name: demo
  replicas: 2
  env:
    - name: MODE
      value: "fast"   # a comment
```

```sql
SELECT o.id, c.name, SUM(l.qty * l.price) AS total
FROM orders o
JOIN customers c ON c.id = o.customer_id
JOIN lines l ON l.order_id = o.id
WHERE o.created_at > now() - interval '7 days'
GROUP BY o.id, c.name;
```

```html
<!doctype html>
<html lang="en">
  <body class="home">
    <a href="https://example.com/">Example</a>
  </body>
</html>
```

```css
.card > .title:hover {
  color: #1a5fb4;
  margin: 0 auto;
  font: 600 1rem/1.4 system-ui, sans-serif;
}
```

```markdown
# A heading

* a list item with **bold** and `code`
```

```toml
[server]
host = "127.0.0.1"
port = 8080
```

```ini
[main]
retries = 3
; a comment
```

```dockerfile
FROM python:3.13-slim
WORKDIR /app
COPY . .
RUN pip install --no-cache-dir -r requirements.txt
CMD ["python", "main.py"]
```

```nginx
server {
    listen 80;
    server_name chat.example.com;
    location / { proxy_pass http://127.0.0.1:8000; }
}
```

```go
package main

import "fmt"

func main() {
	for i := 0; i < 3; i++ {
		fmt.Println("step", i)
	}
}
```

```rust
fn main() {
    let items = vec![1, 2, 3];
    let total: i32 = items.iter().sum();
    println!("total = {total}");
}
```

```java
public class Hello {
    public static void main(String[] args) {
        System.out.println("Hello, " + args.length);
    }
}
```

```c
#include <stdio.h>

int main(void) {
    printf("%d\n", 42);
    return 0;
}
```

```cpp
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v{1, 2, 3};
    for (auto n : v) std::cout << n << '\n';
}
```

```csharp
using System;

class Program {
    static void Main() => Console.WriteLine("Hello");
}
```

```text
A plain text block. Nothing in here is coloured.
```

```somelang
A language the highlighter doesn't know. It shows plain, with the name still in the label.
```

```
A fence with no language at all.
```

## Diffs

```diff
diff --git a/app.conf b/app.conf
index 1111111..2222222 100644
--- a/app.conf
+++ b/app.conf
@@ -1,5 +1,5 @@
 name = demo
-retries = 3
+retries = 5
 timeout = 30
-mode = slow
+mode = fast
 log = on
```

```patch
--- a/notes.txt
+++ b/notes.txt
@@ -1,2 +1,3 @@
 first line
+an added line
 last line
```

## Diagrams

A top-to-bottom flowchart with a subgraph, a two-line label, an `&amp;`, a cylinder, a labelled edge, a dotted
edge and a two-way edge:

```mermaid
flowchart TB
    User(["Person"])
    subgraph Front["Front end"]
        Web["Web app<br/>runs in the browser"]
        Edge["Proxy &amp; cache"]
    end
    subgraph Back["Back end"]
        Api["API<br/>stateless"]
        Db[("Records")]
    end
    User --> Web
    Web --> Edge
    Edge -->|"HTTPS request"| Api
    Api --> Db
    Api -.-> Log["Audit log"]
    Api <--> Queue["Job queue"]
```

A left-to-right flowchart:

```mermaid
flowchart LR
    A["Upload"] --> B["Check"]
    B -->|"ok"| C["Store"]
    B -->|"bad"| D["Reject"]
    C --> E[("Archive")]
```

A sequence diagram with an actor, an alias, an alt block and a two-line note:

```mermaid
sequenceDiagram
    actor Person
    participant App as Web app
    participant Auth as Sign-in service
    Person->>App: Open the page
    App->>Auth: Ask who this is
    alt signed in
        Auth-->>App: The person's name
        App-->>Person: Show their library
    else not signed in
        Auth-->>App: No session
        App-->>Person: Show the sign-in page
    end
    Note over App,Auth: Sessions last a week<br/>and renew on use
```

Other diagram types Mermaid ships:

```mermaid
classDiagram
    class Shape {
        +String name
        +area() float
    }
    class Circle {
        +float radius
    }
    Shape <|-- Circle
```

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Running: start
    Running --> Idle: stop
    Running --> [*]: finish
```

```mermaid
erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ LINE : contains
```

```mermaid
gantt
    title A small plan
    dateFormat YYYY-MM-DD
    section Build
    Design :a1, 2026-01-05, 5d
    Code   :after a1, 8d
```

```mermaid
pie title Share of requests
    "Reads" : 70
    "Writes" : 30
```

A diagram that does not parse, to see the failure view (the source and the reason, with no blank box):

```mermaid
flowchart TD
    A["Start" --> B[
```
