"""`python -m vinworker` — same as the `vinworker` console script."""
import sys

from .cli import main

sys.exit(main())
