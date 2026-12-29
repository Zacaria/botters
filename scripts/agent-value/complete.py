import json, sys, time
sys.path.insert(0, '/home/hermes/.hermes/hermes-agent'); sys._hermes_pin_default_home = True
import hermes_bootstrap  # noqa
from hermes_cli.plugins import discover_plugins; discover_plugins()
from agent.auxiliary_client import call_llm, extract_content_or_reasoning
q = json.load(sys.stdin); t = time.time(); route = {}
r = call_llm(provider=q['provider'], model=q['model'], messages=q['messages'], reasoning_config={'effort': q.get('effort', 'high')}, timeout=600, route_info=route)
print(json.dumps({'text': extract_content_or_reasoning(r), 'model': getattr(r, 'model', None), 'route': route, 'seconds': round(time.time() - t, 1)}))
