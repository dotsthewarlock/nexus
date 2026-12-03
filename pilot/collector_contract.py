"""Compatibility shim for alpha.1 pilot tests; canonical implementation lives in scripts."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from scripts.observation_contract import *
