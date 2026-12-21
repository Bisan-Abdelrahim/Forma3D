FROM forma3d-phase3b-scorer:1
RUN python -m pip install --no-cache-dir --only-binary=:all: cadquery==2.8.0 cadquery-ocp==7.9.3.1.1 && python -c "import cadquery, OCP;print(OCP.__version__)"
USER 65534:65534

